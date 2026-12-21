import {
  FACT_LABELS,
  REQUIRED_FACTS,
  type ApplicationFacts,
  type CoverageRequest,
  type FactKey,
} from "./application";

/**
 * Deterministic eligibility rules. No AI here: every outcome comes with
 * human-readable reasons, so an underwriter (or a regulator) can see
 * exactly why a submission was auto-quoted, referred or declined.
 */

export type Decision = "auto_quote" | "refer" | "decline";
export type RuleSeverity = "refer" | "decline";
export type RuleHit = { code: string; severity: RuleSeverity; message: string };
export type RulesResult = { decision: Decision; reasons: RuleHit[] };

export type RulesInput = {
  facts: ApplicationFacts;
  request: CoverageRequest;
  /** Confidence per fact. Facts confirmed by an underwriter count as 1.0. */
  confidence: Partial<Record<FactKey, number>>;
  /** Reference of an earlier open submission for the same company, if any. */
  duplicateOf?: string | null;
  /** True when the company name matched the sanctions screening list. */
  sanctionsHit?: boolean;
};

export const LOW_CONFIDENCE_THRESHOLD = 0.7;

export const APPETITE = {
  maxRevenueDecline: 50_000_000,
  maxRevenueAutoQuote: 20_000_000,
  maxEmployeesAutoQuote: 250,
  maxPriorClaimsDecline: 3,
  excludedIndustries: ["crypto"] as const,
  maxAutoQuoteLimit: 3_000_000,
};

const usd = (n: number) => `$${(n / 1_000_000).toFixed(1)}M`;

export function evaluateRules(input: RulesInput): RulesResult {
  const { facts, request, confidence } = input;
  const hits: RuleHit[] = [];
  const decline = (code: string, message: string) => hits.push({ code, severity: "decline", message });
  const refer = (code: string, message: string) => hits.push({ code, severity: "refer", message });

  // Hard declines: outside the program's appetite.
  if (input.sanctionsHit) {
    decline("SANCTIONS_MATCH", "Company name matches the sanctions screening list.");
  }
  if (facts.industry && (APPETITE.excludedIndustries as readonly string[]).includes(facts.industry)) {
    decline("EXCLUDED_INDUSTRY", "Crypto / digital-asset businesses are excluded from this program.");
  }
  if (facts.annual_revenue_usd != null && facts.annual_revenue_usd > APPETITE.maxRevenueDecline) {
    decline("REVENUE_ABOVE_APPETITE", `Revenue ${usd(facts.annual_revenue_usd)} exceeds the ${usd(APPETITE.maxRevenueDecline)} program maximum.`);
  }
  if (facts.prior_claims_count != null && facts.prior_claims_count >= APPETITE.maxPriorClaimsDecline) {
    decline("LOSS_HISTORY", `${facts.prior_claims_count} prior claims in 5 years (maximum ${APPETITE.maxPriorClaimsDecline - 1}).`);
  }

  // Referrals: a human must look before we quote.
  const missing = REQUIRED_FACTS.filter((k) => facts[k] == null);
  if (missing.length) {
    refer("MISSING_INFORMATION", `Missing: ${missing.map((k) => FACT_LABELS[k]).join(", ")}.`);
  }
  const lowConfidence = REQUIRED_FACTS.filter(
    (k) => facts[k] != null && (confidence[k] ?? 0) < LOW_CONFIDENCE_THRESHOLD,
  );
  if (lowConfidence.length) {
    refer("LOW_CONFIDENCE_EXTRACTION", `Low-confidence extraction: ${lowConfidence.map((k) => FACT_LABELS[k]).join(", ")}.`);
  }
  if (facts.handles_phi && facts.soc2_status === "none" && request.coverages.includes("cyber")) {
    refer("PHI_WITHOUT_SOC2", "Handles protected health information (PHI) with no SOC 2 report.");
  }
  if (
    facts.annual_revenue_usd != null &&
    facts.annual_revenue_usd > APPETITE.maxRevenueAutoQuote &&
    facts.annual_revenue_usd <= APPETITE.maxRevenueDecline
  ) {
    refer("REVENUE_REVIEW_BAND", `Revenue ${usd(facts.annual_revenue_usd)} is above the ${usd(APPETITE.maxRevenueAutoQuote)} auto-quote band.`);
  }
  if (facts.employee_count != null && facts.employee_count > APPETITE.maxEmployeesAutoQuote) {
    refer("HEADCOUNT_REVIEW", `${facts.employee_count} employees exceeds the auto-quote maximum of ${APPETITE.maxEmployeesAutoQuote}.`);
  }
  if (
    facts.prior_claims_count != null &&
    facts.prior_claims_count > 0 &&
    facts.prior_claims_count < APPETITE.maxPriorClaimsDecline
  ) {
    refer("PRIOR_CLAIMS", `${facts.prior_claims_count} prior claim${facts.prior_claims_count === 1 ? "" : "s"} reported; review loss runs.`);
  }
  if (request.limit > APPETITE.maxAutoQuoteLimit) {
    refer("HIGH_LIMIT", `Requested limit of ${usd(request.limit)} needs underwriter sign-off.`);
  }
  if (input.duplicateOf) {
    refer("POSSIBLE_DUPLICATE", `Possible duplicate of open submission ${input.duplicateOf}.`);
  }

  const decision: Decision = hits.some((h) => h.severity === "decline")
    ? "decline"
    : hits.length
      ? "refer"
      : "auto_quote";
  return { decision, reasons: hits };
}
