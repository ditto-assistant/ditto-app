import { useQueryClient } from "@tanstack/solid-query"
import { createFeedbackReport } from "@/api/feedbackReports"
import { submitPairFeedback } from "@/api/pairFeedback"
import { useAuth } from "@/hooks/useAuth"
import { type FeedbackFlagReason, flagComment } from "@/hooks/usePairFeedback"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { applyPairFeedback } from "@/lib/pairFeedbackCache"
import { toast } from "@/lib/toast"
import { getErrorStatus } from "@/types/errors"

/** What identifies a generated image to the people who review its report. */
export interface ReportableImage {
  id: string
  agentId: string
  path?: string
  title?: string
  /** The chat turn that made the image; empty for images made elsewhere. */
  sourcePairID?: string
  /** The graph that owns the file, and so its source turn. */
  kgId?: string
  /** The graph the file was read through, when its row names none. */
  kg?: string
}

/** The source turn is gone, or can't take feedback from this reader. */
const PAIR_UNAVAILABLE = new Set([400, 403, 404, 410])

/**
 * Reports a generated image to the Ditto team (DITTO-4430). The report goes on
 * the chat turn that made the image, exactly like "Report response". An image
 * with no such turn (made in Studio, or its chat was deleted) is filed as a
 * feedback report instead, so every image that offers the action can use it.
 */
export function useGeneratedImageReport() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const send = async (
    uid: string,
    image: ReportableImage,
    reason: FeedbackFlagReason,
    details: string
  ): Promise<void> => {
    const identity = `Generated image: ${image.path || image.title || image.id} (artifact ${image.id}, agent ${image.agentId})`
    const comment = flagComment(
      reason,
      details ? `${identity}\n${details}` : identity
    )
    const pairId = image.sourcePairID?.trim()
    const kgId = image.kgId ?? image.kg

    if (pairId && kgId !== undefined) {
      const saved = await submitPairFeedback({
        pairId,
        kgId,
        feedbackType: "dislike",
        comment,
      })
      if (saved.ok) {
        applyPairFeedback(queryClient, uid, pairId, {
          type: "dislike",
          comment,
        })
        return
      }
      const status = getErrorStatus(saved.err)
      if (status === undefined || !PAIR_UNAVAILABLE.has(status))
        throw saved.err ?? new Error("Failed to submit report")
    }

    const filed = await createFeedbackReport(uid, {
      category: "other",
      title: `[FLAG] Generated image reported: ${reason}`,
      summary: comment,
      userMessageQuote: details || reason,
      ...(pairId ? { sourcePairId: pairId } : {}),
      metadata: {
        kind: "generated_image_report",
        reason,
        artifactId: image.id,
        agentId: image.agentId,
        kgId: kgId ?? null,
        path: image.path ?? null,
      },
    })
    if (!filed.ok) throw filed.err ?? new Error("Failed to submit report")
    void queryClient.invalidateQueries({ queryKey: ["feedback-reports"] })
    void queryClient.invalidateQueries({ queryKey: ["feedback-summary"] })
  }

  /** Resolves true only once the server has stored the report. */
  return async (
    image: ReportableImage,
    reason: FeedbackFlagReason,
    details?: string
  ): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid) {
      toast.error(t(msg("Please sign in to submit feedback")))
      return false
    }
    try {
      await send(uid, image, reason, details?.trim() ?? "")
    } catch (error) {
      console.error("Failed to submit report:", error)
      toast.error(t(msg("Failed to submit report")))
      return false
    }
    track("feedback", { action: "flag", context: reason })
    toast.success(t(msg("Report submitted. Thank you.")))
    return true
  }
}
