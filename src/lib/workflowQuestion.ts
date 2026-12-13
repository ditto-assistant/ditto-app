import { z } from "zod"
import type { RecipeRun } from "@/api/recipes"
import { notificationGraphId } from "@/lib/notificationPresence"
import { SYSTEM_NOTIFICATION_ORIGIN } from "@/lib/systemNotificationEvent"
import type { Memory } from "@/types/memory"

// These IDs are used in API paths. The question, draft and answer never come
// from chat metadata. They are read from the signed-in owner's run.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,180}$/)
const deliverySchema = z.object({
  recipeId: id,
  runId: id,
  stepRunId: id,
  userId: z.string().min(1),
  kgId: z.string(),
  sessionId: z.string().min(1),
  trigger: z.string().min(1),
})

export type WorkflowQuestionDelivery = z.infer<typeof deliverySchema>

/**
 * Only the server's question in its original conversation. In particular,
 * undefined means an unresolved Space, while "" means Personal Main.
 */
export function workflowQuestionFor(
  pair: Pick<Memory, "messageOrigin" | "source" | "authorUID" | "metadata">,
  scope: { actorUID?: string; kgID?: string; sessionId?: string }
): WorkflowQuestionDelivery | undefined {
  if (
    pair.messageOrigin !== SYSTEM_NOTIFICATION_ORIGIN ||
    pair.source !== "notification" ||
    !scope.actorUID ||
    (pair.authorUID && pair.authorUID !== scope.actorUID)
  )
    return
  const parsed = deliverySchema.safeParse(pair.metadata?.workflowQuestion)
  if (!parsed.success) return
  const q = parsed.data
  if (
    q.trigger === "chat" ||
    q.userId !== scope.actorUID ||
    q.sessionId !== scope.sessionId ||
    notificationGraphId(q.kgId, q.userId) !== scope.kgID
  )
    return
  return q
}

export function matchesWorkflowQuestion(
  delivery: WorkflowQuestionDelivery,
  run: RecipeRun
): boolean {
  return (
    run.id === delivery.runId &&
    run.recipeId === delivery.recipeId &&
    run.userId === delivery.userId &&
    run.trigger === delivery.trigger &&
    notificationGraphId(run.kgId, run.userId) ===
      notificationGraphId(delivery.kgId, delivery.userId) &&
    run.stepRuns.some(
      (step) =>
        step.id === delivery.stepRunId &&
        step.recipeRunId === delivery.runId &&
        step.kind === "ask"
    )
  )
}
