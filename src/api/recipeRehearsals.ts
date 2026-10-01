import { z } from "zod"
import type { RecipeSource, RecipeWriteSpec } from "@/api/recipes"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { getErrorCode, getErrorStatus } from "@/types/errors"

/**
 * Trying a workflow once before it is saved (a "rehearsal"): the draft runs on
 * the real executor with reads for real and every other action held, and a
 * check compares the result with what the workflow is for. A draft that falls
 * short may come back repaired. Nothing is saved as a run. See backend
 * docs/roadmap/2026-09-conversation-to-workflow.md §11.2.
 */

export const REHEARSAL_STATUSES = [
  "running",
  "passed",
  "partial",
  "failed",
] as const
export type RehearsalStatus = (typeof REHEARSAL_STATUSES)[number]

/** The backend answers this code when trying is switched off for the user. */
export const REHEARSAL_UNAVAILABLE_CODE = "workflow_rehearsal_unavailable"

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "")

const list = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(z.unknown())
    .nullish()
    .transform((items) =>
      (items ?? []).flatMap((value) => {
        const parsed = item.safeParse(value)
        return parsed.success ? [parsed.data as z.infer<T>] : []
      })
    )

export const RehearsalStepSchema = z.object({
  name: text,
  status: z.enum(["completed", "failed", "skipped"]).catch("completed"),
  outputPreview: text,
  error: text,
})
export type RehearsalStep = z.infer<typeof RehearsalStepSchema>

export const RehearsalHeldSchema = z.object({
  step: text,
  tool: z.string().min(1),
  effect: text,
  note: text,
})
export type RehearsalHeld = z.infer<typeof RehearsalHeldSchema>

export const RecipeRehearsalSchema = z.object({
  id: z.string(),
  // An unknown status reads as running: the poll continues until it settles.
  status: z.enum(REHEARSAL_STATUSES).catch("running"),
  summary: text,
  checks: list(z.object({ label: z.string(), ok: z.boolean() })),
  steps: list(RehearsalStepSchema),
  output: z.unknown().optional(),
  held: list(RehearsalHeldSchema),
  // A WriteSpec the backend revised and tried again; validated where it is
  // applied (the editor), so an odd one never breaks the whole result.
  repairedSpec: z.unknown().optional(),
  repairNote: text,
  firstTry: z
    .object({ status: z.string().catch(""), summary: text })
    .nullish()
    .catch(undefined),
  costMillicents: z.number().catch(0).optional(),
  createdAt: text,
  finishedAt: text,
})
export type RecipeRehearsal = z.infer<typeof RecipeRehearsalSchema>

const StartRehearsalSchema = z.object({ rehearsalId: z.string().min(1) })

export interface StartRehearsalRequest {
  spec: RecipeWriteSpec
  inputs?: Record<string, unknown>
  source?: RecipeSource
  kgId?: string
}

const userBase = (userId: string) =>
  `/api/v2/users/${encodeURIComponent(userId)}`

export const recipeRehearsalPath = (userId: string, id: string) =>
  `${userBase(userId)}/recipe-rehearsals/${encodeURIComponent(id)}`

/** Start trying a draft once; answers with the id to poll. */
export function startRecipeRehearsal(
  userId: string,
  req: StartRehearsalRequest
): Promise<Result<z.infer<typeof StartRehearsalSchema>>> {
  return fetchDittoAPI(
    `${userBase(userId)}/recipes/rehearse`,
    StartRehearsalSchema,
    {
      method: "POST",
      body: {
        spec: req.spec,
        ...(req.inputs && Object.keys(req.inputs).length
          ? { inputs: req.inputs }
          : {}),
        ...(req.source ? { source: req.source } : {}),
        ...(req.kgId ? { kgId: req.kgId } : {}),
      },
    }
  )
}

export function getRecipeRehearsal(
  userId: string,
  id: string
): Promise<Result<RecipeRehearsal>> {
  return fetchDittoAPI(recipeRehearsalPath(userId, id), RecipeRehearsalSchema)
}

/** Trying is switched off for this person (or the backend predates it). */
export function isRehearsalUnavailable(error: unknown): boolean {
  if (getErrorCode(error) === REHEARSAL_UNAVAILABLE_CODE) return true
  // An older backend has no such route at all.
  return getErrorStatus(error) === 404 || getErrorStatus(error) === 405
}
