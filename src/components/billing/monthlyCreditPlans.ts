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
    code: "flex",
    name: "Flex",
    amountCents: 500,
    modelTier: 1,
    description: "Light usage",
    note: "Start here for occasional chat and memory work.",
  },
  {
    code: "plus",
    name: "Plus",
    amountCents: 2000,
    modelTier: 2,
    description: "Regular chat",
    note: "Better fit when Ditto is part of the workday.",
  },
  {
    code: "pro",
    name: "Pro",
    amountCents: 10000,
    modelTier: 3,
    description: "Heavy workflows",
    note: "For live mode, image work, and frequent model switching.",
  },
]
