import type { InputParam } from "@/api/recipes"
import {
  isTypedInput,
  typedAnswerFromText,
} from "@/components/workflows/typedInputs"

/** "spreadsheet_id" → "Spreadsheet id". */
export function humanizeInput(name: string): string {
  const words = name.replace(/[_-]+/g, " ").trim()
  return words ? words[0].toUpperCase() + words.slice(1) : name
}

export function inputToText(v: unknown): string {
  if (v === undefined || v === null) return ""
  if (Array.isArray(v)) return v.map(String).join(", ")
  if (typeof v === "object") return JSON.stringify(v)
  return String(v)
}

/** A field's text as the input's type; undefined when empty or unreadable. */
export function parseInput(p: InputParam, text: string): unknown {
  const s = text.trim()
  if (!s) return undefined
  if (isTypedInput(p)) return typedAnswerFromText(p, text)
  switch (p.type) {
    case "number": {
      const n = Number(s)
      return Number.isFinite(n) ? n : undefined
    }
    case "boolean":
      return /^(true|yes|1|on)$/i.test(s)
    case "array":
      if (s.startsWith("["))
        try {
          const v: unknown = JSON.parse(s)
          return Array.isArray(v) ? v : undefined
        } catch {
          return undefined
        }
      return s
        .split(",")
        .map((x) => x.trim().replace(/^#/, ""))
        .filter(Boolean)
    case "object":
      try {
        return JSON.parse(s) as unknown
      } catch {
        return undefined
      }
    default:
      return s
  }
}

/**
 * The inputs a run cannot start without: required, with no saved default and
 * no value already in hand. The backend refuses a run that leaves one out.
 */
export function inputsToCollect(
  params: InputParam[],
  given: Record<string, unknown> = {}
): InputParam[] {
  return params.filter(
    (p) =>
      p.required &&
      (p.default === undefined || p.default === null) &&
      given[p.name] === undefined
  )
}
