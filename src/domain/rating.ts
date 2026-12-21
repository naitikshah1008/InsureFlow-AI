import { z } from "zod";
import type { ApplicationFacts, Coverage, CoverageRequest } from "./application";

/**
 * Deterministic, versioned rating engine.
 *
 * `rate()` is a pure function: same facts + same request + same table
 * version always produce the same premium. Every quote stores the table
 * version it used, so any historical quote can be reproduced exactly.
 *
 * All numbers are ILLUSTRATIVE. They are not a filed rating plan.
 */

const factorTable = () => z.record(z.string(), z.number().positive());

export const ratingTableSchema = z.object({
  version: z.string(),
  effective_date: z.string(),
  lines: z.record(
    z.string(),
    z.object({
      /**
       * Banded exposure rating: each slice of revenue is charged its own rate
       * per $1K, with lower marginal rates as revenue grows.
       */
      revenue_bands: z
        .array(z.object({ up_to: z.number().positive().nullable(), rate_per_thousand: z.number().positive() }))
        .min(1),
      minimum_premium: z.number().positive(),
      industry: factorTable(),
      /** Increased-limit factors, keyed by limit in dollars. */
      limit: factorTable(),
      /** Retention (deductible) credits, keyed by retention in dollars. */
      retention: factorTable(),
      soc2: factorTable().optional(),
      data_sensitivity: z
        .object({ phi: z.number().positive(), pii: z.number().positive(), none: z.number().positive() })
        .optional(),
      /** Surcharge by number of prior claims; the last entry applies to anything above. */
      prior_claims: z.array(z.number().positive()).min(1),
    }),
  ),
});
export type RatingTable = z.infer<typeof ratingTableSchema>;

export type RatingFactor = { name: string; detail: string; value: number };
export type RatedLine = {
  coverage: Coverage;
  exposure_premium: number;
  base_premium: number;
  minimum_applied: boolean;
  factors: RatingFactor[];
  premium: number;
};
export type RatingResult =
  | { ok: true; version: string; lines: RatedLine[]; total: number }
  | { ok: false; version: string; missing: string[] };

const round = (n: number) => Math.round(n);

export function rate(
  facts: ApplicationFacts,
  request: CoverageRequest,
  table: RatingTable,
): RatingResult {
  const missing: string[] = [];
  if (facts.annual_revenue_usd == null) missing.push("annual_revenue_usd");
  if (facts.industry == null) missing.push("industry");
  if (facts.prior_claims_count == null) missing.push("prior_claims_count");
  if (request.coverages.includes("cyber")) {
    if (facts.soc2_status == null) missing.push("soc2_status");
    if (facts.handles_phi == null) missing.push("handles_phi");
    if (facts.handles_pii == null) missing.push("handles_pii");
  }
  if (missing.length) return { ok: false, version: table.version, missing };

  const lines: RatedLine[] = request.coverages.map((coverage) => {
    const plan = table.lines[coverage];
    if (!plan) throw new Error(`Rating table ${table.version} has no plan for ${coverage}`);

    const exposure = bandedExposure(facts.annual_revenue_usd!, plan.revenue_bands);
    const base = Math.max(exposure, plan.minimum_premium);
    const factors: RatingFactor[] = [];

    factors.push({
      name: "Industry",
      detail: facts.industry!,
      value: lookup(plan.industry, facts.industry!, "industry"),
    });
    factors.push({
      name: "Limit",
      detail: `$${(request.limit / 1_000_000).toFixed(0)}M`,
      value: lookup(plan.limit, String(request.limit), "limit"),
    });
    factors.push({
      name: "Retention",
      detail: `$${(request.retention / 1000).toFixed(0)}K`,
      value: lookup(plan.retention, String(request.retention), "retention"),
    });
    if (plan.soc2) {
      factors.push({
        name: "Security controls",
        detail: `SOC 2: ${facts.soc2_status}`,
        value: lookup(plan.soc2, facts.soc2_status!, "soc2"),
      });
    }
    if (plan.data_sensitivity) {
      const level = facts.handles_phi ? "phi" : facts.handles_pii ? "pii" : "none";
      factors.push({ name: "Data sensitivity", detail: level.toUpperCase(), value: plan.data_sensitivity[level] });
    }
    const claims = facts.prior_claims_count!;
    factors.push({
      name: "Loss history",
      detail: `${claims} prior claim${claims === 1 ? "" : "s"}`,
      value: plan.prior_claims[Math.min(claims, plan.prior_claims.length - 1)],
    });

    const premium = round(factors.reduce((acc, f) => acc * f.value, base));
    return {
      coverage,
      exposure_premium: round(exposure),
      base_premium: round(base),
      minimum_applied: exposure < plan.minimum_premium,
      factors,
      premium,
    };
  });

  return { ok: true, version: table.version, lines, total: lines.reduce((a, l) => a + l.premium, 0) };
}

export function bandedExposure(revenue: number, bands: { up_to: number | null; rate_per_thousand: number }[]) {
  let premium = 0;
  let floor = 0;
  for (const band of bands) {
    const ceiling = band.up_to ?? Infinity;
    const slice = Math.max(0, Math.min(revenue, ceiling) - floor);
    premium += (slice / 1000) * band.rate_per_thousand;
    if (revenue <= ceiling) break;
    floor = ceiling;
  }
  return premium;
}

function lookup(map: Record<string, number>, key: string, what: string): number {
  const v = map[key];
  if (v == null) throw new Error(`No ${what} factor for "${key}"`);
  return v;
}

/** The rating tables seeded into the database. v1.2 is current. */
export const SEED_RATING_TABLES: RatingTable[] = [
  {
    version: "v1.1",
    effective_date: "2026-07-01",
    lines: {
      tech_eo: {
        revenue_bands: [{ up_to: 1_000_000, rate_per_thousand: 3.8 }, { up_to: 5_000_000, rate_per_thousand: 1.4 }, { up_to: null, rate_per_thousand: 0.5 }],
        minimum_premium: 2500,
        industry: { saas: 1.0, devtools: 0.9, fintech: 1.3, healthtech: 1.35, ecommerce: 1.15, ai_ml: 1.2, crypto: 2.0, other: 1.1 },
        limit: { "1000000": 1.0, "2000000": 1.6, "3000000": 2.05, "5000000": 2.8 },
        retention: { "10000": 1.0, "25000": 0.92, "50000": 0.85 },
        prior_claims: [1.0, 1.15, 1.35, 1.6],
      },
      cyber: {
        revenue_bands: [{ up_to: 1_000_000, rate_per_thousand: 2.6 }, { up_to: 5_000_000, rate_per_thousand: 1.0 }, { up_to: null, rate_per_thousand: 0.35 }],
        minimum_premium: 1800,
        industry: { saas: 1.0, devtools: 0.95, fintech: 1.4, healthtech: 1.45, ecommerce: 1.2, ai_ml: 1.15, crypto: 2.2, other: 1.1 },
        limit: { "1000000": 1.0, "2000000": 1.55, "3000000": 1.95, "5000000": 2.6 },
        retention: { "10000": 1.0, "25000": 0.9, "50000": 0.82 },
        soc2: { none: 1.1, in_progress: 0.97, type1: 0.92, type2: 0.85 },
        data_sensitivity: { phi: 1.25, pii: 1.1, none: 1.0 },
        prior_claims: [1.0, 1.2, 1.4, 1.7],
      },
    },
  },
  {
    version: "v1.2",
    effective_date: "2026-11-01",
    lines: {
      tech_eo: {
        revenue_bands: [{ up_to: 1_000_000, rate_per_thousand: 4.0 }, { up_to: 5_000_000, rate_per_thousand: 1.5 }, { up_to: null, rate_per_thousand: 0.5 }],
        minimum_premium: 2500,
        industry: { saas: 1.0, devtools: 0.9, fintech: 1.35, healthtech: 1.4, ecommerce: 1.15, ai_ml: 1.25, crypto: 2.0, other: 1.1 },
        limit: { "1000000": 1.0, "2000000": 1.6, "3000000": 2.05, "5000000": 2.8 },
        retention: { "10000": 1.0, "25000": 0.92, "50000": 0.85 },
        prior_claims: [1.0, 1.15, 1.35, 1.6],
      },
      cyber: {
        revenue_bands: [{ up_to: 1_000_000, rate_per_thousand: 2.8 }, { up_to: 5_000_000, rate_per_thousand: 1.1 }, { up_to: null, rate_per_thousand: 0.4 }],
        minimum_premium: 1800,
        industry: { saas: 1.0, devtools: 0.95, fintech: 1.4, healthtech: 1.5, ecommerce: 1.2, ai_ml: 1.2, crypto: 2.2, other: 1.1 },
        limit: { "1000000": 1.0, "2000000": 1.55, "3000000": 1.95, "5000000": 2.6 },
        retention: { "10000": 1.0, "25000": 0.9, "50000": 0.82 },
        soc2: { none: 1.1, in_progress: 0.97, type1: 0.92, type2: 0.85 },
        data_sensitivity: { phi: 1.25, pii: 1.1, none: 1.0 },
        prior_claims: [1.0, 1.2, 1.4, 1.7],
      },
    },
  },
];

export const CURRENT_RATING_VERSION = "v1.2";
