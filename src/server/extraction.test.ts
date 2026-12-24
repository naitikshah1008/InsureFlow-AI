import { describe, expect, it } from "vitest";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";
import { MAX_LLM_CHARS, buildPrompt, capHedgedNumbers, extractFacts, pdfToPages, verifyCitations } from "./extraction";

async function extractSample(slug: string) {
  const s = SAMPLES.find((x) => x.slug === slug)!;
  const pages = await pdfToPages(await renderPacketPdf(s.form.companyName, s.pages));
  const { fields } = await extractFacts(pages);
  return Object.fromEntries(fields.map((f) => [f.key, f]));
}

describe("heuristic extraction on sample packets", () => {
  it("reads a clean packet with high confidence", async () => {
    const f = await extractSample("ledgerline");
    expect(f.legal_name.value).toBe("Ledgerline, Inc.");
    expect(f.annual_revenue_usd.value).toBe(3_800_000);
    expect(f.employee_count.value).toBe(34);
    expect(f.total_funding_usd.value).toBe(12_000_000);
    expect(f.industry.value).toBe("saas");
    expect(f.handles_pii.value).toBe(true);
    expect(f.handles_phi.value).toBe(false);
    expect(f.soc2_status.value).toBe("type2");
    expect(f.prior_claims_count.value).toBe(0);
    expect(f.annual_revenue_usd.page).toBe(2);
  });

  it("flags vague headcount with low confidence", async () => {
    const f = await extractSample("carebridge");
    expect(f.employee_count.value).toBe(28);
    expect(f.employee_count.confidence).toBeLessThan(0.7);
    expect(f.industry.value).toBe("healthtech");
    expect(f.handles_phi.value).toBe(true);
    expect(f.soc2_status.value).toBe("none");
    expect(f.prior_claims_count.value).toBe(1);
    expect(f.annual_revenue_usd.value).toBe(2_400_000);
  });

  it.each([
    ["tokenvault", { industry: "crypto", annual_revenue_usd: 14_200_000, employee_count: 61 }],
    ["fieldnote", { industry: "devtools", annual_revenue_usd: 900_000, soc2_status: "type1" }],
    ["parcelpath", { industry: "ecommerce", annual_revenue_usd: 26_500_000, soc2_status: "in_progress" }],
    ["northpine", { industry: "fintech", annual_revenue_usd: 6_200_000, employee_count: 48 }],
    ["brightwave", { industry: "ai_ml", annual_revenue_usd: 7_400_000, prior_claims_count: 2 }],
  ])("extracts %s", async (slug, expected) => {
    const f = await extractSample(slug);
    for (const [k, v] of Object.entries(expected)) expect(f[k].value, k).toBe(v);
  });
});

describe("citation verification", () => {
  it("caps confidence when the quote is not in the document", () => {
    const [field] = verifyCitations(
      [{ key: "employee_count", value: 500, confidence: 0.99, source: "We have 500 employees.", page: 1 }],
      ["We have 34 full-time employees."],
    );
    expect(field.confidence).toBeLessThanOrEqual(0.5);
  });

  it.each([null, "", "   ", "A:", "."])("caps confidence when the quote is missing or blank (%j)", (source) => {
    const [field] = verifyCitations(
      [{ key: "employee_count", value: 34, confidence: 0.99, source, page: 1 }],
      ["A: We have 34 full-time employees."],
    );
    expect(field.confidence).toBe(0.5);
  });

  it("leaves a fact the model did not find alone", () => {
    const missing = { key: "employee_count" as const, value: null, confidence: 0, source: null, page: null };
    expect(verifyCitations([missing], ["No headcount here."])).toEqual([missing]);
  });

  it("keeps confidence and fixes the page when the quote is found across a line break", () => {
    const [field] = verifyCitations(
      [{ key: "employee_count", value: 34, confidence: 0.9, source: "We currently employ 34 full-time employees.", page: 3 }],
      ["intro", "We currently employ 34\nfull-time employees."],
    );
    expect(field.confidence).toBe(0.9);
    expect(field.page).toBe(2);
  });
});

describe("hedged-number check", () => {
  const field = (source: string, confidence = 0.95) =>
    capHedgedNumbers([{ key: "employee_count", value: 28, confidence, source, page: 1 }])[0].confidence;

  it("caps confidence when the source is vague, whatever the model reported", () => {
    expect(field("We are a team of roughly 25-30 people.")).toBe(0.6);
    expect(field("We have about 40 employees.")).toBe(0.6);
    expect(field("Headcount is ~35.")).toBe(0.6);
    expect(field("Between 20 to 30 people.", 0.7)).toBe(0.6);
  });

  it("leaves precise numbers alone", () => {
    expect(field("We currently employ 34 full-time employees.")).toBe(0.95);
    expect(field("We closed 2025 at $2.4M ARR.")).toBe(0.95);
  });

  it("only applies to numeric facts", () => {
    const [f] = capHedgedNumbers([{ key: "industry", value: "saas", confidence: 0.9, source: "roughly a SaaS company", page: 1 }]);
    expect(f.confidence).toBe(0.9);
  });
});

describe("LLM prompt cap", () => {
  it("passes a normal packet through untouched", () => {
    expect(buildPrompt(["Page one.", "Page two."])).toBe("--- Page 1 ---\nPage one.\n\n--- Page 2 ---\nPage two.");
  });

  it("bounds what a huge upload can send to the model", () => {
    const pages = Array.from({ length: 500 }, () => "x".repeat(5_000));
    const prompt = buildPrompt(pages);
    expect(prompt.length).toBeLessThanOrEqual(MAX_LLM_CHARS);
    expect(prompt).not.toContain("--- Page 21 ---");
  });
});
