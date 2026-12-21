import { z } from "zod";

/**
 * The single source of truth for what an application looks like.
 * The same schemas validate LLM output, form input and what we persist.
 */

export const INDUSTRIES = [
  "saas",
  "devtools",
  "fintech",
  "healthtech",
  "ecommerce",
  "ai_ml",
  "crypto",
  "other",
] as const;
export type Industry = (typeof INDUSTRIES)[number];

export const INDUSTRY_LABELS: Record<Industry, string> = {
  saas: "B2B SaaS",
  devtools: "Developer tools",
  fintech: "Fintech",
  healthtech: "Healthtech",
  ecommerce: "E-commerce",
  ai_ml: "AI / ML",
  crypto: "Crypto / digital assets",
  other: "Other",
};

export const SOC2_STATUSES = ["none", "in_progress", "type1", "type2"] as const;
export type Soc2Status = (typeof SOC2_STATUSES)[number];

export const SOC2_LABELS: Record<Soc2Status, string> = {
  none: "None",
  in_progress: "In progress",
  type1: "Type I",
  type2: "Type II",
};

export const COVERAGES = ["tech_eo", "cyber"] as const;
export type Coverage = (typeof COVERAGES)[number];

export const COVERAGE_LABELS: Record<Coverage, string> = {
  tech_eo: "Technology E&O",
  cyber: "Cyber liability",
};

export const LIMITS = [1_000_000, 2_000_000, 3_000_000, 5_000_000] as const;
export const RETENTIONS = [10_000, 25_000, 50_000] as const;

/** Underwriting facts about the company, extracted from documents. */
export const applicationFactsSchema = z.object({
  legal_name: z.string().min(1).nullable(),
  industry: z.enum(INDUSTRIES).nullable(),
  annual_revenue_usd: z.number().int().nonnegative().nullable(),
  employee_count: z.number().int().nonnegative().nullable(),
  total_funding_usd: z.number().int().nonnegative().nullable(),
  handles_pii: z.boolean().nullable(),
  handles_phi: z.boolean().nullable(),
  soc2_status: z.enum(SOC2_STATUSES).nullable(),
  prior_claims_count: z.number().int().nonnegative().nullable(),
});
export type ApplicationFacts = z.infer<typeof applicationFactsSchema>;
export type FactKey = keyof ApplicationFacts;

export const FACT_KEYS = Object.keys(applicationFactsSchema.shape) as FactKey[];

export const FACT_LABELS: Record<FactKey, string> = {
  legal_name: "Legal name",
  industry: "Industry",
  annual_revenue_usd: "Annual revenue",
  employee_count: "Employees",
  total_funding_usd: "Total funding",
  handles_pii: "Handles PII",
  handles_phi: "Handles PHI",
  soc2_status: "SOC 2",
  prior_claims_count: "Prior claims (5 yrs)",
};

/** Facts the rules engine cannot work without. */
export const REQUIRED_FACTS: FactKey[] = [
  "industry",
  "annual_revenue_usd",
  "employee_count",
  "handles_pii",
  "handles_phi",
  "soc2_status",
  "prior_claims_count",
];

/** What the applicant asked for on the form. */
export const coverageRequestSchema = z.object({
  coverages: z.array(z.enum(COVERAGES)).min(1, "Pick at least one coverage"),
  limit: z.coerce
    .number()
    .refine((v) => (LIMITS as readonly number[]).includes(v), "Invalid limit"),
  retention: z.coerce
    .number()
    .refine((v) => (RETENTIONS as readonly number[]).includes(v), "Invalid retention"),
});
export type CoverageRequest = z.infer<typeof coverageRequestSchema>;

/** One extracted field, as the AI produced it, with its evidence. */
export type ExtractedField = {
  key: FactKey;
  value: ApplicationFacts[FactKey];
  confidence: number; // 0..1
  source: string | null; // verbatim quote from the document
  page: number | null; // 1-based
};

/** Parse a single fact value with that field's own schema. */
export function parseFactValue(key: FactKey, raw: unknown) {
  return applicationFactsSchema.shape[key].safeParse(raw);
}
