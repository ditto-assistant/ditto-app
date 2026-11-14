import type { AmnesiaMemory, AmnesiaResult } from "@/api/amnesiaAB"
import { msg } from "@/i18n"

export const AMNESIA_FLAG = "amnesia_ab"

/** Questions a stranger answers badly and memory answers well. */
export const EVERYDAY_QUESTIONS = [
  msg("What should I cook tonight?"),
  msg("Help me plan my week"),
  msg("What gift should I get someone close to me?"),
]
export const SUBJECT_QUESTION = msg("What's my next step on {{subject}}?")

/**
 * A question handed from the Home card to the surface. The surface takes it
 * once on mount and runs it, so a tap on a suggestion is one step. Nothing
 * renders from it, so it is a plain value rather than a signal.
 */
let pendingQuestion: string | null = null
export const queueAmnesiaQuestion = (question: string | null) => {
  pendingQuestion = question
}
export const takeAmnesiaQuestion = (): string | null => {
  const question = pendingQuestion
  pendingQuestion = null
  return question
}

type Translate = (text: string, vars?: Record<string, string>) => string

export interface SuggestedQuestion {
  text: string
  /** The subject it came from, when it came from one. */
  subject?: string
}

/**
 * Questions a stranger answers badly and memory answers well. The first ones
 * name the person's own top subjects; the everyday ones fill the rest. Copy is
 * passed in already translated so this stays a pure function.
 */
export function suggestedQuestions(
  subjects: readonly string[],
  copy: {
    subject: Translate
    everyday: readonly string[]
  },
  limit = 4
): SuggestedQuestion[] {
  const fromSubjects: SuggestedQuestion[] = []
  const seen = new Set<string>()
  for (const raw of subjects) {
    const subject = raw.trim()
    const key = subject.toLowerCase()
    if (!subject || subject.length > 40 || seen.has(key)) continue
    seen.add(key)
    fromSubjects.push({ text: copy.subject(subject, { subject }), subject })
    if (fromSubjects.length === 2) break
  }
  // Everyday first, then alternate, so the first chip always lands.
  const out: SuggestedQuestion[] = []
  const everyday = copy.everyday.map((text) => ({ text }))
  while (out.length < limit && (everyday.length || fromSubjects.length)) {
    const next = everyday.shift()
    if (next) out.push(next)
    const mine = fromSubjects.shift()
    if (mine && out.length < limit) out.push(mine)
  }
  return out
}

/** Memories the remembered answer cited, in the order the server returned. */
export function usedMemories(result: AmnesiaResult): AmnesiaMemory[] {
  const used = new Set(result.usedIds)
  return result.memories.filter((memory) => used.has(memory.id))
}

/** The 1-based number each used memory carries in the answer and chip row. */
export function memoryNumbers(result: AmnesiaResult): Map<string, number> {
  return new Map(result.usedIds.map((id, index) => [id, index + 1]))
}

export type SourceKind =
  | "telegram"
  | "slack"
  | "email"
  | "calendar"
  | "document"
  | "agent"
  | "chat"

/** Map a memory `source` ("chat", "chat:telegram:…", "mcp", …) to an icon kind. */
export function sourceKind(source: string | undefined): SourceKind {
  const s = (source ?? "").toLowerCase()
  if (s.includes("telegram")) return "telegram"
  if (s.includes("slack") || s.includes("discord")) return "slack"
  if (s.includes("mail")) return "email"
  if (s.includes("calendar")) return "calendar"
  if (s.includes("drive") || s.includes("doc") || s.includes("file"))
    return "document"
  if (s.includes("mcp") || s.includes("agent") || s.includes("claude"))
    return "agent"
  return "chat"
}

/** "Oct 2" this year, "Oct 2, 2025" otherwise. */
export function memoryDate(
  timestamp: string | undefined,
  now = new Date()
): string {
  if (!timestamp) return ""
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })
}

/** Word count of a text, the unit the reveal advances by. */
export const wordCount = (text: string) =>
  text.split(/(\s+)/).filter((part) => part.trim()).length

/**
 * The first `words` words of a text, keeping its own spacing, so a reveal
 * never reflows the part already shown.
 */
export function revealText(text: string, words: number): string {
  if (words <= 0) return ""
  // A fully revealed text keeps its trailing space for the next segment.
  if (words >= wordCount(text)) return text
  let seen = 0
  let end = 0
  const pattern = /\S+/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    seen++
    end = match.index + match[0].length
    if (seen >= words) return text.slice(0, end)
  }
  return text
}

/**
 * Split a word budget across consecutive segments: each gets the words left
 * after the ones before it.
 */
export function revealSegments<T extends { text: string }>(
  segments: readonly T[],
  words: number
): Array<T & { shown: string }> {
  let left = words
  return segments.map((segment) => {
    const shown = revealText(segment.text, left)
    left -= wordCount(segment.text)
    return { ...segment, shown }
  })
}

/** Split leading and trailing whitespace off a phrase. */
export function edgeSpace(text: string): {
  lead: string
  core: string
  trail: string
} {
  const lead = /^\s*/.exec(text)?.[0] ?? ""
  const rest = text.slice(lead.length)
  const trail = /\s*$/.exec(rest)?.[0] ?? ""
  return { lead, core: rest.slice(0, rest.length - trail.length), trail }
}
