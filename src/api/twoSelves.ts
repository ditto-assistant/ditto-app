import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Two Selves (Receipts Duel): the person's past and present stance on one
 * subject, told only with quotes the server verified against the cited
 * memory. Backend: pkg/services/twoselves, routes /api/v5/two-selves/*.
 */

export const TWO_SELVES_FLAG = "two_selves"

export const TwoSelvesSuggestionSchema = z.object({
  subjectId: z.string(),
  topic: z.string(),
  headline: z.string(),
  pastStance: z.string(),
  presentStance: z.string(),
  from: z.string(),
  to: z.string(),
  memoryCount: z.number(),
})
export type TwoSelvesSuggestion = z.infer<typeof TwoSelvesSuggestionSchema>

export const TwoSelvesSuggestionsSchema = z.object({
  suggestions: z.array(TwoSelvesSuggestionSchema),
})

const ReceiptSchema = z.object({
  at: z.string(),
  pairId: z.string(),
  quote: z.string(),
  source: z.string().optional(),
})
export type TwoSelvesReceipt = z.infer<typeof ReceiptSchema>

const RoundSchema = z.object({
  point: z.string(),
  past: ReceiptSchema,
  present: ReceiptSchema,
})
export type TwoSelvesRound = z.infer<typeof RoundSchema>

const TimelinePointSchema = z.object({
  at: z.string(),
  pairId: z.string(),
  side: z.enum(["past", "present"]),
})
export type TwoSelvesTimelinePoint = z.infer<typeof TimelinePointSchema>

export const TwoSelvesDuelSchema = z.object({
  subjectId: z.string().optional(),
  topic: z.string(),
  pastStance: z.string(),
  presentStance: z.string(),
  shiftAt: z.string(),
  rounds: z.array(RoundSchema),
  timeline: z.array(TimelinePointSchema),
  dropped: z.number().optional(),
})
export type TwoSelvesDuel = z.infer<typeof TwoSelvesDuelSchema>

export type TwoSelvesVerdict = "past" | "present" | "both"

export const TwoSelvesVerdictResponseSchema = z.object({
  pairId: z.string(),
  content: z.string(),
})
export type TwoSelvesVerdictResponse = z.infer<
  typeof TwoSelvesVerdictResponseSchema
>

/** `?graph=` for a non-Main space; Main sends nothing. */
export const twoSelvesQuery = (kgID?: string) =>
  kgID ? `?${new URLSearchParams({ graph: kgID })}` : ""

export const twoSelvesSuggestionsURL = (kgID?: string) =>
  `/api/v5/two-selves/suggestions${twoSelvesQuery(kgID)}`

export type TwoSelvesSubject =
  | { subjectId: string; topic?: string }
  | { subjectId?: undefined; topic: string }

export function requestTwoSelvesDuel(
  subject: TwoSelvesSubject,
  kgID?: string,
  signal?: AbortSignal
): Promise<TwoSelvesDuel> {
  return fetchDittoAPIOrThrow(
    `/api/v5/two-selves/duel${twoSelvesQuery(kgID)}`,
    TwoSelvesDuelSchema,
    {
      method: "POST",
      body: subject.subjectId
        ? { subjectId: subject.subjectId }
        : { topic: subject.topic },
      signal,
    }
  )
}

export interface TwoSelvesVerdictInput {
  subjectId?: string
  topic: string
  verdict: TwoSelvesVerdict
  note?: string
  pastStance: string
  presentStance: string
}

export function saveTwoSelvesVerdict(
  input: TwoSelvesVerdictInput,
  kgID?: string
): Promise<TwoSelvesVerdictResponse> {
  return fetchDittoAPIOrThrow(
    `/api/v5/two-selves/verdict${twoSelvesQuery(kgID)}`,
    TwoSelvesVerdictResponseSchema,
    { method: "POST", body: input }
  )
}
