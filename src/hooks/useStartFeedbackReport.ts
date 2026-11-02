import { useComposeContext } from "@/contexts/ComposeContext"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { requestNewChat } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useAuth } from "@/hooks/useAuth"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { msg, useT } from "@/i18n"

/**
 * Start a feedback report in chat (DITTO-1994). Opens a main chat with a
 * prefilled request; once the person adds what happened and sends it, the
 * agent drafts it with file_feedback_for_team and nothing reaches the team
 * until they review and send that draft. Settings ▸ Feedback and the account
 * menu both use this, so there is one way to file feedback.
 *
 * Nothing is submitted here, and a draft the person already typed is kept.
 * Returns true when the report started now and will focus the composer;
 * false when there is no account yet or a leave guard (an unsaved editor)
 * holds it until the person decides.
 */
export function useStartFeedbackReport(): () => boolean {
  const t = useT()
  const compose = useComposeContext()
  const threads = useThreads()
  const { user } = useAuth()
  return () => {
    if (!user()?.uid) return false
    const start = () => {
      const uid = user()?.uid
      if (!uid) return
      const prompt = t(
        msg(
          "Help me draft a report about a problem or idea. Don't send it yet."
        )
      )
      const switchingFromThread = !!threads.activeThreadId()
      if (switchingFromThread) {
        queueComposerPrefill(uid, MAIN_SESSION_ID, prompt, {
          onBlocked: "discard",
        })
        threads.setActiveThreadId(null)
        requestNewChat()
      } else {
        requestNewChat()
        if (!compose.message().trim()) compose.setMessage(prompt)
      }
      requestAnimationFrame(() => compose.focusMainInput())
    }
    if (deferSurfaceLeave(start)) return false
    start()
    return true
  }
}
