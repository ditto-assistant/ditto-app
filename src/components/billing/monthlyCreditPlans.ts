import type { DodoPlanCode } from "@/api/v5/billing"

export interface MonthlyCreditPlanOption {
  code: DodoPlanCode
  name: string
  amountCents: number
  modelTier: number
  description: string
  note: string
}

export const MONTHLY_CREDIT_PLAN_OPTIONS: readonly MonthlyCreditPlanOption[] = [
  {
    code: "usage",
    name: "Pay as you go",
    amountCents: 0,
    modelTier: 1,
    description: "Usage billing",
    note: "Connect a payment method once. Ditto bills for usage during each billing cycle.",
  },
]
