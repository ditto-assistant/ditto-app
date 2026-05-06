import {
  type BillingUsageSummary,
  BillingUsageSummarySchema,
} from "@/api/v5/billing"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const EMPTY_BILLING_USAGE: BillingUsageSummary = {
  periodStart: "",
  periodEnd: "",
  totalReceiptCount: 0,
  totalDittoTokenCost: 0,
  totalUsageUnits: 0,
  estimatedCostCents: 0,
  estimatedMeterCents: 0,
  dimensions: [],
}

export function useBillingUsage() {
  return useDittoQuery({
    queryKey: "billing-usage",
    url: "/api/v5/billing/usage",
    schema: BillingUsageSummarySchema,
    fallback: EMPTY_BILLING_USAGE,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: true,
  })
}
