import {
  isSharedOwnerPending,
  sharedAgentNeedsNotice,
  waitForSharedOwner,
} from "@/api/agentShares"
import { msg, type useT } from "@/i18n"
import { toast } from "@/lib/toast"

/**
 * Waits until it is known whose chat this is, before anything about a send
 * changes. False when it turns out to be a shared one whose note about the
 * owner's AI account the person couldn't have seen yet: nothing is sent, the
 * note is there now, and they decide again.
 */
export async function sharedAgentNoteWasShown(
  threadId: string | null | undefined,
  kgID: string | undefined,
  t: ReturnType<typeof useT>
): Promise<boolean> {
  if (kgID !== "" || !threadId || !isSharedOwnerPending(threadId)) return true
  await waitForSharedOwner(threadId)
  if (!sharedAgentNeedsNotice(threadId)) return true
  toast.info(
    t(msg("Read the note above the message field, then send again.")),
    { id: "shared-agent-note" }
  )
  return false
}
