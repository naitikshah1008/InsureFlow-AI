import { describe, expect, it } from "vitest";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";
import { extractFacts, pdfToPages, verifyCitations } from "./extraction";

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

  it("keeps confidence and fixes the page when the quote is found across a line break", () => {
    const [field] = verifyCitations(
      [{ key: "employee_count", value: 34, confidence: 0.9, source: "We currently employ 34 full-time employees.", page: 3 }],
      ["intro", "We currently employ 34\nfull-time employees."],
    );
    expect(field.confidence).toBe(0.9);
    expect(field.page).toBe(2);
  });
});
