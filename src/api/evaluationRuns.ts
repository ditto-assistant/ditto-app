import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
const integer = z.number().int().safe().nonnegative()
export const EvaluationRunSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  phase: z.enum(["competition", "confirmation"]).optional(),
  appId: z.string(),
  estimateMicrousd: integer,
  capMicrousd: integer,
  capCredits: integer,
  chargedCredits: integer,
  heldCredits: integer,
  state: z.enum(["proposed", "approved", "closed", "canceled"]),
  stopRequested: z.boolean().optional(),
  expiresAt: z.string(),
  approvedAt: z.string().nullable().optional(),
})
export const EvaluationRunsSchema = z.object({
  enabled: z.boolean(),
  runs: z.array(EvaluationRunSchema),
})
export type EvaluationRun = z.infer<typeof EvaluationRunSchema>
export const getEvaluationRuns = (user: User, signal?: AbortSignal) =>
  fetchDittoAPIOrThrow("/api/v5/evaluation-runs", EvaluationRunsSchema, {
    user,
    signal,
  })
export const approveEvaluationRun = (user: User, run: EvaluationRun) =>
  fetchDittoAPIOrThrow(
    `/api/v5/evaluation-runs/${encodeURIComponent(run.id)}/approve`,
    EvaluationRunSchema,
    { user, method: "POST", body: { capMicrousd: run.capMicrousd } }
  )
export const cancelEvaluationRun = (user: User, id: string) =>
  fetchDittoAPIOrThrow(
    `/api/v5/evaluation-runs/${encodeURIComponent(id)}/cancel`,
    EvaluationRunSchema,
    { user, method: "POST", body: {} }
  )
