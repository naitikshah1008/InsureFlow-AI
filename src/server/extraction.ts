import "server-only";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import {
  FACT_KEYS,
  INDUSTRIES,
  SOC2_STATUSES,
  parseFactValue,
  type ExtractedField,
  type FactKey,
  type Industry,
  type Soc2Status,
} from "@/domain/application";

/**
 * AI document extraction.
 *
 * The model only *reads*: it returns each fact with a confidence score and
 * a verbatim quote from the document. We then verify every quote against
 * the actual text. A quote we cannot find caps that field's confidence, so
 * a hallucinated value is routed to a human instead of being trusted.
 */

export type ExtractionResult = { extractor: string; fields: ExtractedField[] };

export async function pdfToPages(pdf: Uint8Array): Promise<string[]> {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(doc, { mergePages: false });
  return text;
}

export async function extractFacts(pages: string[]): Promise<ExtractionResult> {
  const result = process.env.OPENAI_API_KEY ? await llmExtract(pages) : heuristicExtract(pages);
  return { ...result, fields: capHedgedNumbers(verifyCitations(result.fields, pages)) };
}

// ---------------------------------------------------------------------------
// LLM extractor
// ---------------------------------------------------------------------------

const evidence = <T extends z.ZodType>(value: T) =>
  z.object({
    value: value.nullable(),
    confidence: z.number().describe("0 to 1. Below 0.7 if the document is vague, implied or contradictory."),
    source_quote: z.string().nullable().describe("Exact sentence copied verbatim from the document."),
    page: z.number().int().nullable().describe("1-based page number of source_quote."),
  });

const llmSchema = z.object({
  legal_name: evidence(z.string()),
  industry: evidence(z.enum(INDUSTRIES)),
  annual_revenue_usd: evidence(z.number().describe("Annual or annual recurring revenue in whole US dollars.")),
  employee_count: evidence(z.number().describe("Current headcount. If a range is given, use the midpoint and lower confidence.")),
  total_funding_usd: evidence(z.number().describe("Total equity raised to date, in whole US dollars.")),
  handles_pii: evidence(z.boolean()),
  handles_phi: evidence(z.boolean()),
  soc2_status: evidence(z.enum(SOC2_STATUSES)),
  prior_claims_count: evidence(z.number().describe("Claims or incidents in the past five years.")),
});

const SYSTEM = `You extract underwriting facts from a startup's insurance submission documents.
Rules:
- Only use what the documents say. If a fact is not stated, return value null and confidence 0.
- source_quote must be copied exactly from the document text, not paraphrased.
- Lower the confidence when the document is vague ("roughly", "about", "plan to"), implied, or contradictory.
- Industry: pick the closest category. crypto covers any digital-asset or token business.`;

/**
 * Upper bound on what one submission can send to the model. Submission
 * packets are a few pages; this stops a huge upload on a public demo from
 * running up the bill. Facts beyond the cap come back null and are referred.
 */
export const MAX_LLM_PAGES = 20;
export const MAX_LLM_CHARS = 60_000;

export function buildPrompt(pages: string[]): string {
  const prompt = pages
    .slice(0, MAX_LLM_PAGES)
    .map((p, i) => `--- Page ${i + 1} ---\n${p}`)
    .join("\n\n");
  return prompt.length > MAX_LLM_CHARS ? prompt.slice(0, MAX_LLM_CHARS) : prompt;
}

async function llmExtract(pages: string[]): Promise<ExtractionResult> {
  const modelId = process.env.OPENAI_MODEL ?? "gpt-5-mini";
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const prompt = buildPrompt(pages);

  // Bounded retry: transport errors are retried by the SDK (maxRetries);
  // a response that fails schema validation gets exactly one more attempt.
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { output } = await generateText({
        model: openai(modelId),
        system: SYSTEM,
        prompt,
        output: Output.object({ schema: llmSchema }),
        maxRetries: 2,
        // A hung call must fail well before the job's lease runs out.
        abortSignal: AbortSignal.timeout(45_000),
      });
      const fields = FACT_KEYS.map((key): ExtractedField => {
        const raw = output[key];
        const parsed = parseFactValue(key, raw.value);
        return {
          key,
          value: parsed.success ? parsed.data : null,
          confidence: parsed.success ? clamp01(raw.confidence) : 0,
          source: raw.source_quote,
          page: raw.page,
        };
      });
      return { extractor: `openai:${modelId}`, fields };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`AI extraction failed after 2 attempts: ${errorMessage(lastError)}`);
}

// ---------------------------------------------------------------------------
// Deterministic fallback extractor (no API key needed)
// ---------------------------------------------------------------------------

type Hit = { value: ExtractedField["value"]; confidence: number; source: string; page: number };

/** Split a page into sentences without breaking on decimals like "$3.8". */
function sentences(page: string): string[] {
  return blocks(page).flatMap((b) =>
    b
      .split(/(?<=[.!?])\s+(?=[A-Z])/)
      .map((x) => x.trim())
      .filter(Boolean),
  );
}

/**
 * Re-join wrapped lines into paragraphs, keeping short unpunctuated lines
 * (page headers, section titles) as their own blocks.
 */
function blocks(page: string): string[] {
  const out: string[] = [];
  let buf = "";
  for (const line of page.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const isHeading = line.length < 60 && !/[.!?:,;)]$/.test(line) && !/^[QA]:/.test(line);
    if (isHeading) {
      if (buf) out.push(buf);
      out.push(line);
      buf = "";
    } else {
      buf = buf ? `${buf} ${line}` : line;
      if (/[.!?]$/.test(line) && line.length < 80) {
        out.push(buf);
        buf = "";
      }
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** The first sentence (searching page by page) matching a pattern. */
function find(pages: string[], re: RegExp): { m: RegExpMatchArray; sentence: string; page: number } | null {
  for (let i = 0; i < pages.length; i++) {
    for (const sentence of sentences(pages[i])) {
      const m = sentence.match(re);
      if (m) return { m, sentence, page: i + 1 };
    }
  }
  return null;
}

/** The answer to a questionnaire question whose text matches `q`. */
function answer(pages: string[], q: RegExp): { text: string; source: string; page: number } | null {
  for (let i = 0; i < pages.length; i++) {
    const blocks = pages[i].split(/\n(?=Q:)/);
    for (const b of blocks) {
      const [qLine, ...rest] = b.split(/\nA:\s*/);
      if (q.test(qLine) && rest.length) {
        const text = flat(rest.join(" "));
        return { text, source: `A: ${text}`, page: i + 1 };
      }
    }
  }
  return null;
}

const MONEY = /\$\s?([\d.,]+)\s*(million|m|k|thousand)?\b/i;

function money(s: string): number | null {
  const m = s.match(MONEY);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ""));
  const unit = (m[2] ?? "").toLowerCase();
  const mult = unit === "million" || unit === "m" ? 1_000_000 : unit === "k" || unit === "thousand" ? 1_000 : 1;
  return Math.round(n * mult);
}

const WORD_NUMBERS: Record<string, number> = { zero: 0, none: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5 };

function heuristicExtract(pages: string[]): ExtractionResult {
  const hits: Partial<Record<FactKey, Hit>> = {};

  const namePage = pages.findIndex((p) => /Legal name:/i.test(p));
  if (namePage !== -1) {
    const m = pages[namePage].match(/Legal name:\s*(.+)/i)!;
    hits.legal_name = { value: m[1].trim(), confidence: 0.95, source: m[0].trim(), page: namePage + 1 };
  }

  const revenue = find(pages, /\$[\d.,]+\s*(?:million|M|K)?\b.*\b(?:ARR|revenue)\b|\b(?:ARR|revenue)\b.*\$[\d.,]+/i);
  if (revenue) {
    const v = money(revenue.sentence);
    if (v != null) hits.annual_revenue_usd = { value: v, confidence: 0.9, source: revenue.sentence, page: revenue.page };
  }

  const range = find(pages, /\b(?:roughly|about|approximately|around)\s+(\d+)\s*[-–]\s*(\d+)\s+(?:people|employees)/i);
  const exact = find(pages, /\b(\d{1,5})\s+(?:full-time\s+)?(?:employees|people)\b|\b(?:employs|employ)\s+(\d{1,5})\b/i);
  if (range) {
    const mid = Math.round((+range.m[1] + +range.m[2]) / 2);
    hits.employee_count = { value: mid, confidence: 0.55, source: range.sentence, page: range.page };
  } else if (exact) {
    hits.employee_count = { value: +(exact.m[1] ?? exact.m[2]), confidence: 0.9, source: exact.sentence, page: exact.page };
  }

  const funding = find(pages, /\braised\b.*\$[\d.,]+/i);
  if (funding) {
    const v = money(funding.sentence);
    if (v != null) hits.total_funding_usd = { value: v, confidence: 0.85, source: funding.sentence, page: funding.page };
  }

  const industry = classifyIndustry(pages);
  if (industry) hits.industry = industry;

  for (const [key, q] of [
    ["handles_pii", /personally identifiable|\bPII\b/i],
    ["handles_phi", /protected health|\bPHI\b/i],
  ] as const) {
    const a = answer(pages, q);
    if (!a) continue;
    const yes = /^yes\b/i.test(a.text);
    const no = /^no\b/i.test(a.text);
    hits[key] = { value: yes ? true : no ? false : true, confidence: yes || no ? 0.95 : 0.5, source: a.source, page: a.page };
  }

  const soc2 = answer(pages, /SOC 2/i);
  if (soc2) {
    const t = soc2.text;
    const [value, confidence]: [Soc2Status, number] = /type\s*ii\b|type\s*2\b/i.test(t)
      ? ["type2", 0.95]
      : /type\s*i\b|type\s*1\b/i.test(t) && !/starts|fieldwork|plan/i.test(t)
        ? ["type1", 0.9]
        : /in progress|fieldwork|underway/i.test(t)
          ? ["in_progress", 0.85]
          : /not yet|no\b|none|plan to/i.test(t)
            ? ["none", 0.85]
            : ["none", 0.4];
    hits.soc2_status = { value, confidence, source: soc2.source, page: soc2.page };
  }

  const claims = answer(pages, /claims|incidents/i);
  if (claims) {
    const digit = claims.text.match(/\((\d+)\)|^(\d+)\b/);
    const word = claims.text.toLowerCase().match(/^(zero|none|no|one|two|three|four|five)\b/);
    const value = digit ? +(digit[1] ?? digit[2]) : word ? WORD_NUMBERS[word[1]] : null;
    if (value != null) hits.prior_claims_count = { value, confidence: 0.9, source: claims.source, page: claims.page };
  }

  const fields = FACT_KEYS.map((key): ExtractedField => {
    const h = hits[key];
    return h
      ? { key, value: h.value, confidence: h.confidence, source: h.source, page: h.page }
      : { key, value: null, confidence: 0, source: null, page: null };
  });
  return { extractor: "heuristic (set OPENAI_API_KEY for AI extraction)", fields };
}

const INDUSTRY_KEYWORDS: [Industry, RegExp][] = [
  ["crypto", /\bcrypto|digital assets?|\btoken|staking|blockchain/i],
  ["healthtech", /\bhealthtech|clinic|patient|health record|HIPAA/i],
  ["fintech", /\bfintech|payments?\b|payouts|lending|banking/i],
  ["ecommerce", /e-commerce|ecommerce|merchants|checkout|shopper/i],
  ["ai_ml", /machine learning|\bAI\b models|neural/i],
  ["devtools", /developer tool|\bSDK\b|engineering teams/i],
  ["saas", /\bSaaS\b|platform/i],
];

/** Classify from the earliest page that mentions any industry (usually the overview). */
function classifyIndustry(pages: string[]): Hit | null {
  for (let i = 0; i < pages.length; i++) {
    for (const [industry, re] of INDUSTRY_KEYWORDS) {
      const hit = find([pages[i]], re);
      if (hit) return { value: industry, confidence: industry === "saas" ? 0.7 : 0.8, source: hit.sentence, page: i + 1 };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Citation verification
// ---------------------------------------------------------------------------

/** A missing, blank or unverifiable quote caps confidence here, below the review threshold. */
export const UNVERIFIED_CITATION_CAP = 0.5;

export function verifyCitations(fields: ExtractedField[], pages: string[]): ExtractedField[] {
  const normPages = pages.map(norm);
  return fields.map((f) => {
    if (f.value == null) return f;
    const quote = norm((f.source ?? "").trim().replace(/^A:\s*/, ""));
    // A blank or punctuation-only quote would "match" any page, so it is no evidence.
    const foundOn = /[\p{L}\p{N}]/u.test(quote) ? normPages.findIndex((p) => p.includes(quote)) : -1;
    if (foundOn === -1) return { ...f, confidence: Math.min(f.confidence, UNVERIFIED_CITATION_CAP) };
    return { ...f, page: foundOn + 1 };
  });
}

// ---------------------------------------------------------------------------
// Hedged-number check
// ---------------------------------------------------------------------------

/**
 * A model's self-reported confidence varies from run to run. For numbers
 * that drive eligibility and price, a hedged source ("roughly 25-30
 * people", "about $2M") is capped below the review threshold every time,
 * so routing never depends on how confident the model happened to feel.
 */
export const HEDGED_NUMBER_CAP = 0.6;
const NUMERIC_FACTS: FactKey[] = ["annual_revenue_usd", "employee_count", "total_funding_usd", "prior_claims_count"];
const HEDGE = /\b(?:roughly|about|approximately|approx\.?|around|nearly|almost|estimated|circa|or so)\b|~\s*\$?\d|\d\s*(?:-|–|to)\s*\$?\d/i;

export function capHedgedNumbers(fields: ExtractedField[]): ExtractedField[] {
  return fields.map((f) =>
    NUMERIC_FACTS.includes(f.key) && f.value != null && f.source && HEDGE.test(f.source)
      ? { ...f, confidence: Math.min(f.confidence, HEDGED_NUMBER_CAP) }
      : f,
  );
}

const flat = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
const norm = (s: string) => flat(s).toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
