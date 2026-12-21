import {
  INDUSTRY_LABELS,
  SOC2_LABELS,
  type ApplicationFacts,
  type FactKey,
  type Industry,
  type Soc2Status,
} from "@/domain/application";
import { formatCompactUsd } from "./format";

export function formatFact(key: FactKey, value: ApplicationFacts[FactKey] | undefined): string {
  if (value === null || value === undefined) return "—";
  switch (key) {
    case "annual_revenue_usd":
    case "total_funding_usd":
      return formatCompactUsd(value as number);
    case "industry":
      return INDUSTRY_LABELS[value as Industry] ?? String(value);
    case "soc2_status":
      return SOC2_LABELS[value as Soc2Status] ?? String(value);
    case "handles_pii":
    case "handles_phi":
      return value ? "Yes" : "No";
    case "employee_count":
    case "prior_claims_count":
      return String(value);
    default:
      return String(value);
  }
}

export type FactInputKind = "money" | "integer" | "boolean" | "industry" | "soc2" | "text";

export const FACT_INPUT: Record<FactKey, FactInputKind> = {
  legal_name: "text",
  industry: "industry",
  annual_revenue_usd: "money",
  employee_count: "integer",
  total_funding_usd: "money",
  handles_pii: "boolean",
  handles_phi: "boolean",
  soc2_status: "soc2",
  prior_claims_count: "integer",
};
