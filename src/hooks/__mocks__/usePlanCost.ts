// Costs as a payer without a weekly plan sees them, for component tests that
// have no billing providers. Use it with `vi.mock("@/hooks/usePlanCost")`.
import type { TranslateFn } from "@/i18n"
import { formatCredits } from "@/lib/billingFormat"
import { formatCostPerPrompt } from "@/lib/model-families"

const t: TranslateFn = (key, params) =>
  key.replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? ""))

export const CREDITS_PER_MILLICENT = 10_000

export const useCreditCost = () => (millicents: number) =>
  formatCredits(millicents * CREDITS_PER_MILLICENT, t)

export const useDollarCost =
  (digits = 4) =>
  (millicents: number) =>
    `$${(millicents / 100_000).toFixed(millicents > 0 ? digits : 2)}`

export const useEstimatedCost = () => formatCostPerPrompt
