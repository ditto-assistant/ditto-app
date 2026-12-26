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
/** 404: this one try is gone (expired or never existed). */
export const REHEARSAL_NOT_FOUND_CODE = "workflow_rehearsal_not_found"
/** 429: five tries started in the last 24 hours (with Retry-After). */
export const REHEARSAL_DAILY_LIMIT_CODE = "workflow_rehearsal_daily_limit"
/** 429: two tries are already running for this person. */
export const REHEARSAL_BUSY_CODE = "workflow_rehearsal_busy"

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

const sentences = z
  .array(z.unknown())
  .nullish()
  .transform((items) =>
    (items ?? []).filter(
      (item): item is string => typeof item === "string" && !!item.trim()
    )
  )

export const RehearsalStepSchema = z.object({
  name: text,
  // A status this app does not know (a newer backend's) is never shown as
  // done: the step reads as one that did not run.
  status: z.enum(["completed", "failed", "skipped"]).catch("skipped"),
  outputPreview: text,
  error: text,
  // The plain sentence for a failed step, when the backend has one.
  failureReason: text,
  // What the step came back with, in a few words each: a count, a yes or no,
  // the first words of an answer. `key` is the field of the step's output the
  // fact is about, "" for the output as a whole.
  facts: list(z.object({ key: text, text: z.string() })),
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
  // What the try could not cover, in the backend's own plain sentences ("…was
  // tried on the first 2 of 4 items. A real run does all of them.").
  limits: sentences,
  // A WriteSpec the backend revised and tried again. It is an offer: the
  // editor applies it only when the person asks ("Use fix"), and validates it
  // there, so an odd one never breaks the whole result. `repairNote` is one
  // plain sentence on what the fix changed ("Rewrote step 1 so it covers
  // every service in the list."); without a repairedSpec it means no fix was
  // found ("Couldn't fix it automatically.").
  repairedSpec: z.unknown().optional(),
  repairNote: text,
  // The first try, when the result above is the fix's: everything above
  // (steps, held, limits) is then about the fix's try, and this has its own.
  // An older backend sends only the status and summary.
  firstTry: z
    .object({
      status: z.string().catch(""),
      summary: text,
      steps: list(RehearsalStepSchema),
      held: list(RehearsalHeldSchema),
      limits: sentences,
    })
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
        // A try runs real reads on a workflow nobody has agreed to yet, so the
        // backend only starts one the person asked for. Every caller of this
        // function is a tap on "Try it once" / "Try again".
        initiatedBy: "user",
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

/** Today's tries are used up; the workflow can still be created. */
export const isRehearsalDailyLimit = (error: unknown): boolean =>
  getErrorCode(error) === REHEARSAL_DAILY_LIMIT_CODE

/** Two tries are already running; one has to finish first. */
export const isRehearsalBusy = (error: unknown): boolean =>
  getErrorCode(error) === REHEARSAL_BUSY_CODE

/**
 * A failed poll worth asking again after: the network dropped, the backend
 * hiccupped (5xx) or asked the app to slow down (429). The try may well still
 * be running. Any other failure (gone, forbidden, switched off) is final.
 */
export function isRehearsalPollRetryable(error: unknown): boolean {
  const status = getErrorStatus(error)
  return status === undefined || status === 429 || status >= 500
}

/** Trying is switched off for this person (or the backend predates it). */
export function isRehearsalUnavailable(error: unknown): boolean {
  if (getErrorCode(error) === REHEARSAL_UNAVAILABLE_CODE) return true
  // The route exists and this one try is gone (expired): an ordinary failure,
  // and the person can try again.
  if (getErrorCode(error) === REHEARSAL_NOT_FOUND_CODE) return false
  // An older backend has no such route at all.
  return getErrorStatus(error) === 404 || getErrorStatus(error) === 405
}
