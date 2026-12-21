import { describe, expect, it } from "vitest";
import type { ApplicationFacts, CoverageRequest } from "./application";
import { CURRENT_RATING_VERSION, SEED_RATING_TABLES, bandedExposure, rate } from "./rating";
import { evaluateRules } from "./rules";
import { canTransition } from "./workflow";

const table = SEED_RATING_TABLES.find((t) => t.version === CURRENT_RATING_VERSION)!;

const clean: ApplicationFacts = {
  legal_name: "Ledgerline, Inc.",
  industry: "saas",
  annual_revenue_usd: 3_800_000,
  employee_count: 34,
  total_funding_usd: 12_000_000,
  handles_pii: true,
  handles_phi: false,
  soc2_status: "type2",
  prior_claims_count: 0,
};
const request: CoverageRequest = { coverages: ["tech_eo", "cyber"], limit: 1_000_000, retention: 25_000 };
const confident = Object.fromEntries(Object.keys(clean).map((k) => [k, 0.95]));

describe("rules engine", () => {
  it("auto-quotes a clean, in-appetite submission", () => {
    expect(evaluateRules({ facts: clean, request, confidence: confident })).toEqual({ decision: "auto_quote", reasons: [] });
  });

  it("refers PHI without SOC 2 and explains why", () => {
    const r = evaluateRules({ facts: { ...clean, handles_phi: true, soc2_status: "none" }, request, confidence: confident });
    expect(r.decision).toBe("refer");
    expect(r.reasons.map((x) => x.code)).toContain("PHI_WITHOUT_SOC2");
  });

  it("refers when a required fact has low confidence", () => {
    const r = evaluateRules({ facts: clean, request, confidence: { ...confident, employee_count: 0.55 } });
    expect(r.decision).toBe("refer");
    expect(r.reasons[0].code).toBe("LOW_CONFIDENCE_EXTRACTION");
  });

  it("refers when information is missing", () => {
    const r = evaluateRules({ facts: { ...clean, soc2_status: null }, request, confidence: confident });
    expect(r.reasons.map((x) => x.code)).toContain("MISSING_INFORMATION");
  });

  it("declines excluded industries even when other rules would refer", () => {
    const r = evaluateRules({ facts: { ...clean, industry: "crypto", prior_claims_count: 1 }, request, confidence: confident });
    expect(r.decision).toBe("decline");
  });

  it("declines above the revenue maximum and refers in the review band", () => {
    expect(evaluateRules({ facts: { ...clean, annual_revenue_usd: 60_000_000 }, request, confidence: confident }).decision).toBe("decline");
    expect(evaluateRules({ facts: { ...clean, annual_revenue_usd: 26_500_000 }, request, confidence: confident }).decision).toBe("refer");
  });

  it("refers possible duplicates", () => {
    const r = evaluateRules({ facts: clean, request, confidence: confident, duplicateOf: "SUB-1001" });
    expect(r.reasons.map((x) => x.code)).toEqual(["POSSIBLE_DUPLICATE"]);
  });
});

describe("rating engine", () => {
  it("is deterministic and itemized", () => {
    const a = rate(clean, request, table);
    const b = rate(clean, request, table);
    expect(a).toEqual(b);
    if (!a.ok) throw new Error("expected ok");
    expect(a.version).toBe("v1.2");
    expect(a.lines.map((l) => l.coverage)).toEqual(["tech_eo", "cyber"]);
    expect(a.total).toBe(a.lines.reduce((s, l) => s + l.premium, 0));
  });

  it("rates revenue in declining bands", () => {
    const bands = table.lines.tech_eo.revenue_bands;
    // $1M at $4.00/K + $2.8M at $1.50/K
    expect(bandedExposure(3_800_000, bands)).toBe(4_000 + 4_200);
    // $1M at $4.00/K + $4M at $1.50/K + $21.5M at $0.50/K
    expect(bandedExposure(26_500_000, bands)).toBe(4_000 + 6_000 + 10_750);
    expect(bandedExposure(500_000, bands)).toBe(2_000);
  });

  it("computes Tech E&O premium from banded exposure × factors", () => {
    const r = rate(clean, { ...request, coverages: ["tech_eo"] }, table);
    if (!r.ok) throw new Error("expected ok");
    // base 8,200; saas 1.0 × $1M 1.0 × $25K retention 0.92 × 0 claims 1.0
    expect(r.lines[0].base_premium).toBe(8_200);
    expect(r.total).toBe(Math.round(8_200 * 0.92));
  });

  it("applies the minimum premium for small companies", () => {
    const r = rate({ ...clean, annual_revenue_usd: 200_000 }, { ...request, coverages: ["tech_eo"] }, table);
    if (!r.ok) throw new Error("expected ok");
    expect(r.lines[0].minimum_applied).toBe(true);
    expect(r.lines[0].base_premium).toBe(2_500);
  });

  it("charges more for higher limits and less for higher retentions", () => {
    const total = (req: CoverageRequest) => {
      const r = rate(clean, req, table);
      return r.ok ? r.total : NaN;
    };
    expect(total({ ...request, limit: 2_000_000 })).toBeGreaterThan(total(request));
    expect(total({ ...request, retention: 50_000 })).toBeLessThan(total(request));
  });

  it("refuses to price with missing inputs", () => {
    const r = rate({ ...clean, annual_revenue_usd: null }, request, table);
    expect(r).toEqual({ ok: false, version: "v1.2", missing: ["annual_revenue_usd"] });
  });

  it("produces different prices under different table versions", () => {
    const old = rate(clean, request, SEED_RATING_TABLES[0]);
    const cur = rate(clean, request, table);
    expect(old.ok && cur.ok && old.total !== cur.total).toBe(true);
  });
});

describe("workflow state machine", () => {
  it("allows the happy paths", () => {
    expect(canTransition("received", "processing")).toBe(true);
    expect(canTransition("processing", "quoted")).toBe(true);
    expect(canTransition("needs_review", "quoted")).toBe(true);
    expect(canTransition("error", "processing")).toBe(true);
  });

  it("blocks skipping review and re-opening finished submissions", () => {
    expect(canTransition("received", "quoted")).toBe(false);
    expect(canTransition("quoted", "needs_review")).toBe(false);
    expect(canTransition("declined", "quoted")).toBe(false);
    expect(canTransition("quoted", "quoted")).toBe(false);
  });
});
