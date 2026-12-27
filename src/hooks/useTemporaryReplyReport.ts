import { useQueryClient } from "@tanstack/solid-query"
import { createFeedbackReport } from "@/api/feedbackReports"
import { useAuth } from "@/hooks/useAuth"
import { flagComment, type ReportHandler } from "@/hooks/usePairFeedback"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import type { TemporaryChatMessage } from "@/lib/temporaryChats"
import { toast } from "@/lib/toast"

/** What the person saw: the reply's text, or its error if it has none. */
export const temporaryReplyText = (
  message: Pick<TemporaryChatMessage, "output" | "error">
) =>
  message.output
    .filter((part) => part.type === "text")
    .map((part) => part.content)
    .join("") ||
  message.error ||
  ""

/**
 * Report response for temporary chats (DITTO-4434). Their replies are never
 * saved, so there is no pair to flag. The report carries the reply's text
 * instead, and the dialog says so before anything is sent.
 */
export function useTemporaryReplyReport() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return (reply: () => string): ReportHandler => ({
    note: t(msg("The text of this reply is sent to the Ditto team.")),
    submit: async (reason, details) => {
      const uid = user()?.uid
      if (!uid) {
        toast.error(t(msg("Please sign in to submit feedback")))
        return false
      }
      const note = details?.trim() ?? ""
      const filed = await createFeedbackReport(uid, {
        category: "other",
        title: `[FLAG] Temporary chat reply reported: ${reason}`,
        summary: flagComment(reason, note),
        userMessageQuote: note || reason,
        actualBehavior: reply(),
        metadata: { kind: "temporary_reply_report", reason },
      })
      if (!filed.ok) {
        console.error("Failed to submit report:", filed.err)
        toast.error(t(msg("Failed to submit report")))
        return false
      }
      void queryClient.invalidateQueries({ queryKey: ["feedback-reports"] })
      void queryClient.invalidateQueries({ queryKey: ["feedback-summary"] })
      track("feedback", { action: "flag", context: reason })
      return true
    },
  })
}
