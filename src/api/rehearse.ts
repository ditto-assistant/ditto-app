import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Rehearsal Room (backend `pkg/services/rehearse`): predict how one person in
 * a connected chat would react to a draft, from the user's own history with
 * them. Nothing here sends a message. Every predicted line carries `cites`,
 * ids of entries in `evidence` that the server checked were in the model's
 * input.
 */

export const REHEARSAL_FLAG = "rehearsal_room"

export const RehearsalContactSchema = z.object({
  sessionId: z.string(),
  name: z.string(),
  provider: z.string(),
  memorySaving: z.boolean(),
})
export type RehearsalContact = z.infer<typeof RehearsalContactSchema>

export const RehearsalContactsSchema = z.object({
  contacts: z.array(RehearsalContactSchema),
})

export const RehearsalEvidenceSchema = z.object({
  id: z.string(),
  kind: z.enum(["message", "memory"]),
  at: z.string(),
  author: z.string().optional(),
  text: z.string(),
  fromSelf: z.boolean(),
})
export type RehearsalEvidence = z.infer<typeof RehearsalEvidenceSchema>

const Cites = z.array(z.string())

export const RehearsalTemperatureSchema = z.enum([
  "warm",
  "neutral",
  "cool",
  "tense",
])
export type RehearsalTemperature = z.infer<typeof RehearsalTemperatureSchema>

export const RehearsalPointSchema = z.object({ text: z.string(), cites: Cites })
export type RehearsalPoint = z.infer<typeof RehearsalPointSchema>

export const RehearsalPredictionSchema = z.object({
  reaction: z.object({
    text: z.string(),
    temperature: RehearsalTemperatureSchema,
    cites: Cites,
  }),
  confidence: z.enum(["low", "medium", "high"]),
  followUps: z.array(RehearsalPointSchema),
  worries: z.array(RehearsalPointSchema),
  rewrite: z.object({
    text: z.string(),
    why: z.string(),
    cites: Cites.nullish().transform((v) => v ?? []),
  }),
})
export type RehearsalPrediction = z.infer<typeof RehearsalPredictionSchema>

export const RehearsalBasisSchema = z.object({
  since: z.string().optional(),
  messages: z.number(),
  theirMessages: z.number(),
  memories: z.number(),
})
export type RehearsalBasis = z.infer<typeof RehearsalBasisSchema>

export const RehearsalResultSchema = z.object({
  contact: RehearsalContactSchema,
  prediction: RehearsalPredictionSchema,
  evidence: z.array(RehearsalEvidenceSchema),
  basis: RehearsalBasisSchema,
})
export type RehearsalResult = z.infer<typeof RehearsalResultSchema>

export const RehearsalBacktestSchema = z.object({
  sentAt: z.string(),
  contact: RehearsalContactSchema,
  sent: RehearsalEvidenceSchema,
  actual: z.array(RehearsalEvidenceSchema),
  prediction: RehearsalPredictionSchema,
  evidence: z.array(RehearsalEvidenceSchema),
  basis: RehearsalBasisSchema,
  hasMore: z.boolean(),
})
export type RehearsalBacktest = z.infer<typeof RehearsalBacktestSchema>

/** The caller's connected chats, most recently active first. */
export const REHEARSAL_CONTACTS_URL = "/api/v5/rehearse/contacts?limit=40"

const graphQuery = (graph?: string) =>
  graph ? `?${new URLSearchParams({ graph })}` : ""

export function rehearseDraft(
  input: { sessionId: string; senderId?: string; draft: string },
  graph?: string,
  signal?: AbortSignal
): Promise<Result<RehearsalResult>> {
  return fetchDittoAPI(
    `/api/v5/rehearse${graphQuery(graph)}`,
    RehearsalResultSchema,
    { method: "POST", body: input, signal }
  )
}

export function rehearseBacktest(
  input: { sessionId: string; senderId?: string; skip?: number },
  signal?: AbortSignal
): Promise<Result<RehearsalBacktest>> {
  return fetchDittoAPI("/api/v5/rehearse/backtest", RehearsalBacktestSchema, {
    method: "POST",
    body: input,
    signal,
  })
}
