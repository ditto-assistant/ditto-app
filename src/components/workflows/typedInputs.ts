import type { InputParam } from "@/api/recipes"
import {
  GEN_UI_OTHER_VALUE,
  type GenUIInput,
} from "@/components/chat-message/genUIProtocol"
import { inputLabel } from "./workflowInputs"

/**
 * A workflow input that says how it is answered (`kind`) is asked with the
 * same field a chat card asks with (GenUIField). This module is the bridge:
 * an input as that field's question, the field's answer as the value a run is
 * given.
 *
 * The field speaks one shape, a list of strings, with "Other" as a sentinel
 * plus its own text. A run is given the input's JSON type: a string, a
 * number, a boolean, or a list of strings for several choices.
 */

/**
 * The input with a kind, for a place that asks every question with a form
 * field (a question a run stops on). One saved without a kind gets the field
 * its type would have; a list or structured value, which no field edits,
 * is asked as text.
 */
export function withFieldKind(p: InputParam): InputParam {
  if (p.kind) return p
  switch (p.type) {
    case "number":
      return { ...p, kind: "number" }
    case "boolean":
      return { ...p, kind: "boolean" }
    default:
      return { ...p, kind: "text" }
  }
}

/** Whether the input is asked with a form field instead of the plain box. */
export function isTypedInput(p: InputParam): boolean {
  return p.kind !== undefined
}

const hasChoices = (p: InputParam): boolean =>
  p.kind === "select" ||
  p.kind === "radio" ||
  p.kind === "combobox" ||
  p.kind === "multiselect"

/** The input as the question a form field asks. */
export function toGenUIInput(
  p: InputParam,
  opts: { required?: boolean } = {}
): GenUIInput {
  return {
    id: p.name,
    label: inputLabel(p),
    kind: p.kind ?? "text",
    placeholder: "",
    help: p.description ?? "",
    required: opts.required ?? p.required,
    value: "",
    options: (p.options ?? []).map((o) => ({
      value: o.value,
      label: o.label?.trim() || o.value,
      description: "",
    })),
    group: "",
    allowOther: p.allowOther ?? false,
    min: p.min,
    max: p.max,
  }
}

/** What the field holds for an answer. */
export interface TypedDraft {
  values: string[]
  otherText: string
  /**
   * Several unlisted values the "Other" text was made from. The field has one
   * box for them, so they are shown joined; while that text is as it was
   * made, these are the answers, each whole (one may have a comma in it).
   */
  others?: string[]
}

export const emptyTypedDraft: TypedDraft = { values: [], otherText: "" }

/** A value (the usual one, or one already given) as the field shows it. */
export function typedDraftFrom(p: InputParam, value: unknown): TypedDraft {
  if (value === undefined || value === null) return emptyTypedDraft
  if (p.kind === "boolean")
    return typeof value === "boolean"
      ? { values: [value ? "yes" : "no"], otherText: "" }
      : emptyTypedDraft
  if (!hasChoices(p)) {
    const text =
      typeof value === "string" || typeof value === "number"
        ? String(value)
        : ""
    return text ? { values: [text], otherText: "" } : emptyTypedDraft
  }
  const listed = new Set((p.options ?? []).map((o) => o.value))
  const given = (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === "string" && v !== ""
  )
  const values = given.filter((v) => listed.has(v))
  // Anything not on the list is the "Other" answer. The field has one box for
  // it, so several are shown together.
  const other = given.filter((v) => !listed.has(v))
  if (other.length === 0 || !p.allowOther) return { values, otherText: "" }
  return {
    values: [...values, GEN_UI_OTHER_VALUE],
    otherText: other.join(OTHERS_JOIN),
    ...(other.length > 1 ? { others: other } : {}),
  }
}

const OTHERS_JOIN = ", "

/**
 * The draft as the input can still take it: a picked choice the input no
 * longer lists (its choices changed under the answer) is no longer picked.
 * The field is given this, so it never shows a choice that would not be sent.
 */
export function liveTypedDraft(p: InputParam, draft: TypedDraft): TypedDraft {
  if (!hasChoices(p)) return draft
  const listed = new Set((p.options ?? []).map((o) => o.value))
  const values = draft.values.filter((v) =>
    v === GEN_UI_OTHER_VALUE ? p.allowOther === true : listed.has(v)
  )
  return values.length === draft.values.length ? draft : { ...draft, values }
}

/**
 * The value a run is given for the field's answer; undefined when nothing was
 * answered, so the usual value (or "needed") applies.
 */
export function typedAnswer(p: InputParam, draft: TypedDraft): unknown {
  const other = draft.otherText.trim()
  // What is typed in the "Other" box is one answer, commas and all. Several
  // unlisted values shown there together (see typedDraftFrom) come back out
  // as they went in, as long as the text was left as it was.
  const others =
    p.kind === "multiselect" &&
    draft.others &&
    draft.otherText === draft.others.join(OTHERS_JOIN)
      ? draft.others
      : other
        ? [other]
        : []
  // A choice that is no longer one of the input's choices (they changed
  // under an answer already picked) is not an answer.
  const listed = hasChoices(p)
    ? new Set((p.options ?? []).map((o) => o.value))
    : undefined
  const picked = [
    ...new Set(
      draft.values.flatMap((v) =>
        v === GEN_UI_OTHER_VALUE
          ? // Another answer the input no longer takes is not one either.
            listed && !p.allowOther
            ? []
            : others
          : listed && !listed.has(v)
            ? []
            : [v]
      )
    ),
  ]
  switch (p.kind) {
    case "multiselect":
      return picked.length > 0 ? picked : undefined
    case "boolean":
      return picked[0] === "yes" ? true : picked[0] === "no" ? false : undefined
    case "number": {
      const text = (picked[0] ?? "").trim()
      if (!text) return undefined
      const n = Number(text)
      return Number.isFinite(n) ? n : undefined
    }
    case "text":
    case "textarea":
      // Text keeps its spaces; only an all-blank answer is no answer.
      return picked[0]?.trim() ? picked[0] : undefined
    default:
      return picked[0]?.trim() || undefined
  }
}

/** Why an answer cannot be sent, for the field to show. */
export type TypedProblem = "missing" | "tooLow" | "tooHigh" | "otherEmpty"

/**
 * What is wrong with the field's answer, if anything. `needed` is whether the
 * run cannot start without one (required, with no usual value to fall back on).
 */
export function typedProblem(
  p: InputParam,
  draft: TypedDraft,
  needed: boolean
): TypedProblem | undefined {
  if (draft.values.includes(GEN_UI_OTHER_VALUE) && !draft.otherText.trim())
    return "otherEmpty"
  const answer = typedAnswer(p, draft)
  if (answer === undefined) return needed ? "missing" : undefined
  if (typeof answer === "number") {
    if (p.min !== undefined && answer < p.min) return "tooLow"
    if (p.max !== undefined && answer > p.max) return "tooHigh"
  }
  return undefined
}

/**
 * A typed line read as the input's answer, for the places that still ask in a
 * plain box (a try's missing value, a proposal card). A choice may be typed
 * as its value or its label, in any case; several are separated by commas.
 * undefined when the text is empty or is not an answer the input takes.
 */
export function typedAnswerFromText(p: InputParam, text: string): unknown {
  const s = text.trim()
  if (!s) return undefined
  const choice = (word: string): string | undefined => {
    const w = word.trim().toLocaleLowerCase()
    if (!w) return undefined
    const hit = (p.options ?? []).find(
      (o) =>
        o.value.toLocaleLowerCase() === w ||
        (o.label ?? "").trim().toLocaleLowerCase() === w
    )
    return hit?.value ?? (p.allowOther ? word.trim() : undefined)
  }
  switch (p.kind) {
    case "multiselect": {
      const words = s.split(",").filter((w) => w.trim())
      const picked = words.map(choice)
      // Only separators ("," or ", ,") is no answer, not an empty list.
      return picked.length > 0 && picked.every((v) => v !== undefined)
        ? picked
        : undefined
    }
    case "select":
    case "radio":
    case "combobox":
      return choice(s)
    case "boolean":
      if (/^(true|yes|y|1|on)$/i.test(s)) return true
      if (/^(false|no|n|0|off)$/i.test(s)) return false
      return undefined
    case "number": {
      const n = Number(s)
      if (!Number.isFinite(n)) return undefined
      if (p.min !== undefined && n < p.min) return undefined
      if (p.max !== undefined && n > p.max) return undefined
      return n
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
        ? s
        : undefined
    default:
      return text
  }
}
