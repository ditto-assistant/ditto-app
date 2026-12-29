import {
  isSharedOwnerPending,
  sharedAgentNeedsNotice,
  waitForSharedOwner,
} from "@/api/agentShares"
import { msg, type useT } from "@/i18n"
import { toast } from "@/lib/toast"

// How often a waiting send looks whether its Space is known by now.
const SPACE_CHECK_MS = 100

/**
 * Waits until it is known whose chat this is, before anything about a send
 * changes. False when it turns out to be a shared one whose note about the
 * owner's AI account the person couldn't have seen yet: nothing is sent, the
 * note is there now, and they decide again. The caller checks afterwards that
 * the account and the chat are still the same.
 *
 * `spaceKgID` is read again while waiting: "" is a personal chat, undefined a
 * Space that isn't known yet. Only a known Space needs no owner, so its chat
 * goes on as soon as the Space is known.
 *
 * `openChat` is for a send from outside its chat, where the note isn't on the
 * screen: the chat opens instead.
 */
export async function sharedAgentNoteWasShown(
  threadId: string | null | undefined,
  spaceKgID: () => string | undefined,
  t: ReturnType<typeof useT>,
  openChat?: () => void
): Promise<boolean> {
  if (!threadId || spaceKgID()) return true
  if (isSharedOwnerPending(threadId)) {
    let known = false
    const owner = waitForSharedOwner(threadId).then(() => {
      known = true
    })
    while (!known && spaceKgID() === undefined)
      await Promise.race([
        owner,
        new Promise((resolve) => setTimeout(resolve, SPACE_CHECK_MS)),
      ])
    if (!spaceKgID()) await owner
  } else if (!openChat) return true
  if (spaceKgID() || !sharedAgentNeedsNotice(threadId)) return true
  if (openChat) openChat()
  else
    toast.info(
      t(msg("Read the note above the message field, then send again.")),
      { id: "shared-agent-note" }
    )
  return false
}
