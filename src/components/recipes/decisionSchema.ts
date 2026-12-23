import { CONDITION_OPS, VALUELESS_CONDITION_OPS } from "@/api/recipes"
import type { StepCondition } from "@/api/recipes"

// A decision step asks a model one question and branches on the answer. Its
// outputSchema is the shape of the answer: an object whose fields its branch
// guards read as "<outputKey>.<field>". These helpers turn that schema into
// the fields the editor shows and back, and check a branch guard the way the
// backend does at save time (pkg/services/recipes/decision.go), so a guard
// that would be refused is caught in the editor instead.

/** The field types the decision editor offers. */
export const DECISION_FIELD_TYPES = ["boolean", "string", "number"] as const
export type DecisionFieldType = (typeof DECISION_FIELD_TYPES)[number]

/** One field of a decision's answer, as the editor shows it. */
export interface DecisionField {
  name: string
  // One of DECISION_FIELD_TYPES, or whatever a schema written elsewhere says
  // ("integer", "array"), kept so a save here does not change it.
  type: string
  // The values a text field may take ("spam", "abuse", …). Empty: any text.
  enum: string[]
  description: string
  required: boolean
  // Schema keywords the editor does not show, kept through a save.
  extra: Record<string, unknown>
}

type JSONObject = Record<string, unknown>

const isObject = (v: unknown): v is JSONObject =>
  !!v && typeof v === "object" && !Array.isArray(v)

const asString = (v: unknown): string =>
  typeof v === "string" ? v : v == null ? "" : String(v)

/** The answer a new decision step starts with: worth acting on, and why. */
export function starterDecisionSchema(): JSONObject {
  return {
    type: "object",
    properties: {
      worth_acting: {
        type: "boolean",
        description: "Whether this needs doing",
      },
      reason: { type: "string", description: "Why, in one sentence" },
    },
    required: ["worth_acting", "reason"],
  }
}

// A value with its object keys sorted, so two schemas compare by content.
const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])])
  )
}

/** Whether a schema is still exactly the one a new decision starts with. */
export function isStarterDecisionSchema(schema: unknown): boolean {
  try {
    return (
      JSON.stringify(sortKeys(schema)) ===
      JSON.stringify(sortKeys(starterDecisionSchema()))
    )
  } catch {
    return false
  }
}

/** The fields of a decision's outputSchema, in the order it lists them. */
export function decisionFieldsOf(schema: unknown): DecisionField[] {
  if (!isObject(schema) || !isObject(schema.properties)) return []
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.map(asString) : []
  )
  // A field with no name can't be read by a branch and isn't saved.
  return Object.entries(schema.properties)
    .filter(([name]) => name.trim() !== "")
    .map(([name, raw]) => {
      const prop = isObject(raw) ? raw : {}
      const {
        type,
        enum: values,
        description,
        ...extra
      } = prop as JSONObject & { enum?: unknown }
      const kind = asString(type) || "string"
      // Only a text field's allowed values are edited here. Any other field
      // keeps its enum as written (numbers stay numbers) through a save.
      const editsValues = kind === "string"
      return {
        name,
        type: kind,
        enum: editsValues && Array.isArray(values) ? values.map(asString) : [],
        description: asString(description),
        required: required.has(name),
        extra:
          !editsValues && Array.isArray(values)
            ? { ...extra, enum: values }
            : extra,
      }
    })
}

/**
 * The outputSchema for these fields. Keywords of `base` the editor does not
 * show (additionalProperties, $defs, …) are kept. A field with no name is
 * left out, and so is a repeated name.
 */
export function decisionSchemaOf(
  fields: DecisionField[],
  base?: unknown
): JSONObject {
  const rest: JSONObject = isObject(base) ? { ...base } : {}
  delete rest.properties
  delete rest.required
  const properties: JSONObject = {}
  const required: string[] = []
  for (const f of fields) {
    const name = f.name.trim()
    if (!name || name in properties) continue
    const prop: JSONObject = { ...f.extra, type: f.type || "string" }
    // A text field's values are the ones edited here. Any other field keeps
    // the enum it was written with (a yes/no field limited to true stays so);
    // changing a field's type in the editor clears it (DecisionAnswerFields).
    if (f.type === "string") delete prop.enum
    const values = f.enum.map((v) => v.trim()).filter(Boolean)
    if (f.type === "string" && values.length > 0) prop.enum = values
    if (f.description.trim()) prop.description = f.description.trim()
    properties[name] = prop
    if (f.required) required.push(name)
  }
  return { ...rest, type: "object", properties, required }
}

/** The schema of the field at `path` inside a decision, or undefined. */
export function decisionFieldAt(
  schema: unknown,
  path: string[]
): JSONObject | undefined {
  let cur: unknown = schema
  for (const seg of path) {
    if (!isObject(cur) || !isObject(cur.properties)) return undefined
    cur = cur.properties[seg]
  }
  return isObject(cur) ? cur : undefined
}

/** "<outputKey>.<field>" for each top-level field: what a guard can read. */
export function decisionGuardKeys(
  outputKey: string,
  schema: unknown
): string[] {
  const key = outputKey.trim()
  if (!key) return []
  return decisionFieldsOf(schema).map((f) => `${key}.${f.name}`)
}

/**
 * The values a guard on `guardKey` can compare with: a text field's allowed
 * values, or true/false for a yes/no field. Empty when any value goes.
 */
export function decisionGuardValues(
  outputKey: string,
  schema: unknown,
  guardKey: string
): string[] {
  const segs = guardKey.trim().split(".")
  if (segs[0] !== outputKey.trim()) return []
  const field = decisionFieldAt(schema, segs.slice(1))
  if (!field) return []
  if (Array.isArray(field.enum)) return field.enum.map(asString)
  if (field.type === "boolean") return ["true", "false"]
  return []
}

/** Why a decision's outputSchema can't be saved, or null when it can. */
export function decisionSchemaProblem(schema: unknown): string | null {
  if (!isObject(schema))
    return "the decision needs answer fields: what the model decides"
  if (schema.type !== "object")
    return 'the decision\'s answer must be an object ("type": "object")'
  if (
    !isObject(schema.properties) ||
    Object.keys(schema.properties).length === 0
  )
    return "the decision needs at least one answer field"
  return null
}

/**
 * Why a branch guard out of a decision would be refused, or null when it is
 * fine. Mirrors checkDecisionGuard: the guard reads this decision's own
 * declared fields, with a value the field can hold.
 */
export function decisionGuardProblem(
  outputKey: string,
  schema: unknown,
  guard: StepCondition
): string | null {
  const key = guard.key.trim()
  if (!key) return "a branch needs the answer field it checks"
  if (!(CONDITION_OPS as readonly string[]).includes(guard.op))
    return "a branch uses an unknown comparison"
  const own = outputKey.trim()
  const segs = key.split(".")
  if (segs[0] !== own)
    return `a branch must check this decision's answer ("${own}.<field>"), not "${key}"`
  const field = decisionFieldAt(schema, segs.slice(1))
  if (!field) return `"${key}" is not one of the decision's answer fields`
  const value = (guard.value ?? "").trim()
  // The bare key is the whole answer: "triage exists" asks whether there is
  // one, but it has no single value to compare with.
  if (segs.length < 2 && !VALUELESS_CONDITION_OPS.has(guard.op))
    return `a branch compares a field of the answer ("${own}.<field>"), not the whole answer`
  if (!VALUELESS_CONDITION_OPS.has(guard.op) && !value)
    return `the branch on "${key}" needs a value to compare with`
  if (guard.op !== "equals" && guard.op !== "not_equals") return null
  if (Array.isArray(field.enum)) {
    const allowed = field.enum.map(asString)
    if (!allowed.some((v) => v.toLowerCase() === value.toLowerCase()))
      return `the branch on "${key}" compares with "${value}", which the answer can't be (${allowed.join(", ")})`
  }
  if (
    field.type === "boolean" &&
    value.toLowerCase() !== "true" &&
    value.toLowerCase() !== "false"
  )
    return `the branch on "${key}" compares a yes/no answer with "${value}" (use true or false)`
  return null
}
