import type { StepCondition } from "@/api/recipes"
import { conditionValueProblem } from "./conditionText"
import {
  type DecisionField,
  decisionFieldsOf,
  decisionGuardValues,
} from "./decisionSchema"

// A router or a decision takes the first branch whose condition holds (backend
// selectSuccessors), so a branch whose cases are all claimed by the ones before
// it can never run. These helpers find such a branch, and pick a condition for
// a new one that still has something left to match.

export type BranchCondition = Pick<StepCondition, "key" | "op" | "value">

/** The answer a decision's branches read. Not set for a router. */
export interface DecisionAnswer {
  outputKey: string
  schema: unknown
}

const OPPOSITE: Record<string, StepCondition["op"]> = {
  truthy: "falsy",
  falsy: "truthy",
  exists: "not_exists",
  not_exists: "exists",
  equals: "not_equals",
  not_equals: "equals",
  contains: "not_contains",
  not_contains: "contains",
}

const fieldOf = (
  key: string,
  answer?: DecisionAnswer
): DecisionField | undefined =>
  answer &&
  decisionFieldsOf(answer.schema).find(
    (f) => key === `${answer.outputKey.trim()}.${f.name}`
  )

const idOf = (c: BranchCondition) => `${c.op} ${c.value} ${c.key}`

// The condition the way the backend compares it: no outer spaces, any case,
// numbers as numbers. On a yes/no field "is equal to true" is the same check as
// "is yes". Null while it is still being filled in.
function normal(
  c: BranchCondition,
  answer?: DecisionAnswer
): BranchCondition | null {
  const key = c.key.trim()
  if (!key || conditionValueProblem(c, (text) => text)) return null
  const hasOpposite = c.op in OPPOSITE
  const value =
    c.op === "truthy" ||
    c.op === "falsy" ||
    c.op === "exists" ||
    c.op === "not_exists"
      ? ""
      : hasOpposite
        ? c.value.trim().toLowerCase()
        : String(Number(c.value))
  if (
    (c.op === "equals" || c.op === "not_equals") &&
    (value === "true" || value === "false") &&
    fieldOf(key, answer)?.type === "boolean"
  )
    return {
      key,
      op: (c.op === "equals") === (value === "true") ? "truthy" : "falsy",
      value: "",
    }
  return { key, op: c.op, value }
}

/** Why a branch is never taken: the earlier branch like it, or all of them. */
export type NeverTaken = { sameAs: number } | "covered"

/**
 * Whether `branch` is never taken because of the `earlier` ones, which are
 * checked first. Null when it can be, or when that can't be told.
 */
export function neverTaken(
  branch: BranchCondition,
  earlier: BranchCondition[],
  answer?: DecisionAnswer
): NeverTaken | null {
  const own = normal(branch, answer)
  if (!own) return null
  const before = earlier.map((c) => normal(c, answer))
  const ids = before.map((c) => c && idOf(c))
  const sameAs = ids.indexOf(idOf(own))
  if (sameAs >= 0) return { sameAs }
  const has = (c: BranchCondition) => ids.includes(idOf(c))
  const covered = before.some((c) => {
    if (!c) return false
    const op = OPPOSITE[c.op]
    if (op && has({ ...c, op })) return true
    // Every value a text field may have, each with its own branch.
    const field = c.op === "equals" ? fieldOf(c.key, answer) : undefined
    return (
      !!field?.required &&
      field.enum.length > 0 &&
      field.enum.every((v) =>
        has({ key: c.key, op: "equals", value: v.trim().toLowerCase() })
      )
    )
  })
  return covered ? "covered" : null
}

/**
 * A new decision branch's starting condition, valid as soon as it is added:
 * yes, then no, for a yes/no field; each allowed value in turn for a text one;
 * then the next field. It skips what the branches already there have claimed.
 * Null when the decision has no fields yet.
 */
export function nextDecisionGuard(
  answer: DecisionAnswer,
  taken: BranchCondition[]
): StepCondition | null {
  const own = answer.outputKey.trim()
  if (!own) return null
  const options = decisionFieldsOf(answer.schema).flatMap((f) => {
    const key = `${own}.${f.name}`
    const start = (op: StepCondition["op"], value = ""): StepCondition => ({
      key,
      op,
      value,
      otherwise: "skip",
    })
    if (f.type === "boolean") return [start("truthy"), start("falsy")]
    const values = decisionGuardValues(own, answer.schema, key)
    return values.length > 0
      ? values.map((v) => start("equals", v))
      : [start("exists")]
  })
  const why = options.map((o) => neverTaken(o, taken, answer))
  return (
    options.find((_, i) => why[i] === null) ??
    // Nothing is left to match. An unused condition is still the better start.
    options.find((_, i) => why[i] === "covered") ??
    options[0] ??
    null
  )
}
