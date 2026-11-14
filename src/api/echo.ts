import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Echo, the daily memory game. Mirrors backend pkg/services/echo and
 * pkg/api/v5/echo.go. A question's answer and its memory text arrive only in
 * `result`, after the player has answered it.
 */

/** The backend flag key; the surface and Home card stay hidden while off. */
export const ECHO_FEATURE = "echo"

export const EchoKindSchema = z
  .enum(["person", "place", "date", "project", "number", "thing"])
  .catch("thing")
export type EchoKind = z.infer<typeof EchoKindSchema>

const EchoResultSchema = z.object({
  reveal: z.string(),
  excerpt: z.string(),
  pairId: z.string(),
  choice: z.number(),
  answer: z.number(),
  correct: z.boolean(),
  disputed: z.boolean(),
})
export type EchoResult = z.infer<typeof EchoResultSchema>

const EchoQuestionSchema = z.object({
  id: z.string(),
  kind: EchoKindSchema,
  subject: z.string(),
  /** The memory restated with the redacted detail as "____". */
  prompt: z.string(),
  choices: z.array(z.string()),
  memory: z.object({ at: z.string(), source: z.string().optional() }),
  result: EchoResultSchema.optional(),
})
export type EchoQuestion = z.infer<typeof EchoQuestionSchema>

const EchoStreakSchema = z.object({
  current: z.number(),
  best: z.number(),
  playedToday: z.boolean(),
})
export type EchoStreak = z.infer<typeof EchoStreakSchema>

const EchoSubjectSchema = z.object({
  subject: z.string(),
  correct: z.number(),
  total: z.number(),
})
export type EchoSubject = z.infer<typeof EchoSubjectSchema>

export const EchoRoundSchema = z.object({
  day: z.string(),
  number: z.number(),
  questions: z
    .array(EchoQuestionSchema)
    .nullish()
    .transform((v) => v ?? []),
  subjects: z
    .array(EchoSubjectSchema)
    .nullish()
    .transform((v) => v ?? []),
  streak: EchoStreakSchema,
  score: z.number(),
  xp: z.number(),
  complete: z.boolean(),
  notEnough: z.boolean(),
})
export type EchoRound = z.infer<typeof EchoRoundSchema>

export const EchoStatusSchema = z.object({
  day: z.string(),
  number: z.number(),
  streak: EchoStreakSchema,
  score: z.number(),
  total: z.number(),
  started: z.boolean(),
  ready: z.boolean(),
})
export type EchoStatus = z.infer<typeof EchoStatusSchema>

/** The blank marker the backend writes into a prompt. */
export const ECHO_BLANK = "____"

/** The player's IANA zone: an Echo day is a local day. */
export function echoTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

function echoQuery(graphKgID?: string) {
  const params = new URLSearchParams({ tz: echoTimeZone() })
  if (graphKgID) params.set("graph", graphKgID)
  return params.toString()
}

export const echoTodayPath = (graphKgID?: string) =>
  `/api/v5/echo/today?${echoQuery(graphKgID)}`
export const echoStatusPath = (graphKgID?: string) =>
  `/api/v5/echo/status?${echoQuery(graphKgID)}`

export interface EchoAnswerInput {
  day: string
  questionId: string
  choice: number
  /** "Actually, it was…": a wrong answer that was Ditto's mistake. */
  dispute?: boolean
}

export function postEchoAnswer(
  input: EchoAnswerInput,
  graphKgID?: string
): Promise<Result<EchoRound>> {
  const params = new URLSearchParams()
  if (graphKgID) params.set("graph", graphKgID)
  const query = params.toString()
  return fetchDittoAPI(
    `/api/v5/echo/answer${query ? `?${query}` : ""}`,
    EchoRoundSchema,
    { method: "POST", body: { ...input, dispute: input.dispute ?? false } }
  )
}
