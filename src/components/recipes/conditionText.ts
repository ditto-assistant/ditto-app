import {
  type ConditionOp,
  type StepCondition,
  VALUELESS_CONDITION_OPS,
} from "@/api/recipes"
import { msg, type useT } from "@/i18n"

type TranslateFn = ReturnType<typeof useT>

// Everyday words for a condition's operator, read after the value it checks:
// "review.score is greater than 7". Every form, chip and connection label uses
// these, so the raw names ("gt", "truthy") never reach the page.
export const CONDITION_OP_LABELS: Record<ConditionOp, string> = {
  equals: msg("is equal to"),
  not_equals: msg("is not equal to"),
  contains: msg("contains"),
  not_contains: msg("does not contain"),
  exists: msg("exists"),
  not_exists: msg("does not exist"),
  gt: msg("is greater than"),
  lt: msg("is less than"),
  truthy: msg("is yes or not empty"),
  falsy: msg("is no or empty"),
}

// conditionText is a condition as a short label for a chip or a connection.
export function conditionText(
  c: Pick<StepCondition, "key" | "op" | "value"> | null | undefined,
  t: TranslateFn
): string {
  if (!c?.key?.trim()) return ""
  const op = t(CONDITION_OP_LABELS[c.op] ?? c.op)
  return VALUELESS_CONDITION_OPS.has(c.op)
    ? `${c.key} ${op}`
    : `${c.key} ${op} ${c.value ?? ""}`.trim()
}

// isUnknownContextKey: nothing in the workflow provides this key, so a check on
// it never finds a value. Only the part that names the step's result or the
// input is checked; the fields inside a result are not known until it runs.
export function isUnknownContextKey(key: string, keys: string[]): boolean {
  const k = key.trim()
  if (!k) return false
  const [head, field] = k.split(".")
  // What started the run; the backend adds it for an event trigger.
  if (head === "event") return false
  if (head === "inputs" && field) {
    return !keys.some((known) => known.trim() === `inputs.${field}`)
  }
  return !keys.some((known) => known.trim().split(".")[0] === head)
}

// conditionValueProblem: why this comparison could never work as written, or
// null when it can. "more than" and "less than" only compare numbers (backend
// condition.go), so any other value never matches.
export function conditionValueProblem(
  c: Pick<StepCondition, "op" | "value">,
  t: TranslateFn
): string | null {
  if (VALUELESS_CONDITION_OPS.has(c.op)) return null
  const value = (c.value ?? "").trim()
  if (c.op === "gt" || c.op === "lt")
    return value && Number.isFinite(Number(value))
      ? null
      : t(msg("Enter a number to compare with."))
  return value ? null : t(msg("Enter a value to compare with."))
}
