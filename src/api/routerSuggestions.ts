import type { User } from "firebase/auth"
import { z } from "zod"
import type { RemoteSessionTarget } from "@/api/remoteSessionAccess"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export interface RouterSuggestionTarget extends RemoteSessionTarget {
  readonly nativeSessionId: string
  readonly endpointId: string
}

export const RouterSuggestionSchema = z.object({
  id: z.string().min(1),
  source: z.literal("claude-router"),
  text: z.string().trim().min(1),
  controlId: z.string().min(1),
  nativeSessionId: z.uuid(),
  endpointId: z.uuid(),
  threadId: z.string().min(1),
  kgId: z.string(),
  turnKey: z.string().min(1),
  revision: z.number().int().nonnegative().safe(),
  inferenceSessionId: z.string().min(1),
  traceId: z.string().optional(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
})
export const RouterSuggestionSnapshotSchema = z.object({
  suggestion: RouterSuggestionSchema.nullable(),
  revision: z.number().int().nonnegative().safe(),
  turnKey: z.string(),
})
export type RouterSuggestion = z.infer<typeof RouterSuggestionSchema>
export type RouterSuggestionSnapshot = z.infer<
  typeof RouterSuggestionSnapshotSchema
>

export function routerSuggestionMatches(
  target: RouterSuggestionTarget,
  snapshot: RouterSuggestionSnapshot
): boolean {
  const candidate = snapshot.suggestion
  return (
    !candidate ||
    (candidate.controlId === target.controlId &&
      candidate.nativeSessionId === target.nativeSessionId &&
      candidate.endpointId === target.endpointId &&
      candidate.threadId === target.threadId &&
      candidate.kgId === target.graphKgId &&
      candidate.revision === snapshot.revision &&
      candidate.turnKey === snapshot.turnKey)
  )
}

/** Reads a captured native result. This endpoint never generates a suggestion. */
export async function getRouterSuggestion(
  target: RouterSuggestionTarget,
  user: User,
  signal: AbortSignal
): Promise<RouterSuggestionSnapshot> {
  const query = new URLSearchParams({
    threadId: target.threadId,
    graph: target.graphKgId,
  })
  const snapshot = await fetchDittoAPIOrThrow(
    `/api/v5/sessions/${encodeURIComponent(target.controlId)}/router-suggestion?${query}`,
    RouterSuggestionSnapshotSchema,
    { user, signal }
  )
  if (!routerSuggestionMatches(target, snapshot))
    throw new Error("This suggestion is unavailable")
  return snapshot
}
