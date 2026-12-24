import { msg } from "@/i18n"
import type { useT } from "@/i18n"

type Translate = ReturnType<typeof useT>

/**
 * Refusals that no retry of this draft can fix, by machine code only, never
 * the message text. The sending account changed: even an unedited send is
 * pinned to the sender the card showed, so Ditto must draft again. A changed
 * review stays retryable (Undo, then Send, sends the reviewed text), as do
 * network failures and fixable input.
 */
export const TERMINAL_EDIT_REFUSALS: ReadonlySet<string> = new Set([
  "approval_edit_sender_changed",
])

/**
 * Copy for the refusals an edited send can cause (DITTO-2469), chosen by the
 * server's machine code: an allowlist, never the wire text. A refused edit
 * leaves the approval waiting and the person's changes kept. Undefined for
 * any other code, which the card words from the status instead.
 */
export function sendEditRefusalText(
  t: Translate,
  code: string | undefined
): string | undefined {
  switch (code) {
    case "approval_edit_review_changed":
      return t(
        msg("Nothing was sent. Ask Ditto for a new draft of this message.")
      )
    case "approval_edit_empty":
      return t(msg("Write a message to send, or choose Don't send."))
    case "approval_edit_too_long":
      return t(
        msg("This message is too long to send. Shorten it and try again.")
      )
    case "approval_edit_not_allowed":
      return t(
        msg(
          "This message can't be changed here. Send it as it is, or choose Don't send."
        )
      )
    case "approval_edit_always":
      return t(
        msg("An edited message is sent once. Send it without Always allow.")
      )
    case "approval_edit_invalid_recipient":
      return t(
        msg(
          "One of the addresses isn't valid. Check the recipients and try again."
        )
      )
    case "approval_edit_no_recipient":
      return t(msg("Add someone to send this to, or choose Don't send."))
    case "approval_edit_too_many_recipients":
      return t(msg("Too many recipients. Remove some and try again."))
    case "approval_edit_invalid_subject":
      return t(
        msg(
          "The subject can't have line breaks or be that long. Fix it and try again."
        )
      )
    case "approval_edit_sender_changed":
      return t(
        msg(
          "The account this email sends from changed, so nothing was sent. Ask Ditto for a new draft."
        )
      )
    case "approval_edit_mass_mention":
      return t(
        msg(
          "Discord messages can't mention @everyone or @here. Edit the message and try again."
        )
      )
    case "approval_draft_unavailable":
      return t(
        msg(
          "Ditto couldn't load this Gmail draft, so nothing was sent. Check that the draft still exists and try again."
        )
      )
    case "approval_draft_edit_required":
      return t(
        msg("Save your changes to the draft first, then approve sending it.")
      )
    case "approval_draft_changed":
      return t(
        msg(
          "This draft changed since you opened it. Review it again before sending."
        )
      )
    default:
      return undefined
  }
}

/**
 * Copy for refusals when saving edits back to a Gmail draft in place (before
 * sending). Keeps copy focused on saving the draft rather than sending;
 * unrelated codes return undefined so the caller shows its generic save error.
 */
export function draftSaveRefusalText(
  t: Translate,
  code: string | undefined
): string | undefined {
  switch (code) {
    case "approval_draft_unavailable":
      return t(
        msg(
          "Ditto couldn't load this Gmail draft, so your edits weren't saved. Your changes are kept. Check that the draft still exists and try again."
        )
      )
    case "approval_edit_sender_changed":
      return t(
        msg(
          "The account for this draft changed, so your edits weren't saved. Ask Ditto for a new draft."
        )
      )
    case "approval_edit_review_changed":
      return t(
        msg(
          "Your edits weren't saved. Ask Ditto for a new draft of this email."
        )
      )
    case "approval_edit_empty":
      return t(msg("Write a subject or message before saving this draft."))
    case "approval_edit_too_long":
      return t(
        msg("This message is too long to save. Shorten it and try again.")
      )
    case "approval_edit_not_allowed":
      return t(
        msg("This draft can't be edited here. Your changes weren't saved.")
      )
    case "approval_edit_invalid_recipient":
      return t(
        msg(
          "One of the addresses isn't valid. Check the recipients and try saving again."
        )
      )
    case "approval_edit_no_recipient":
      return t(
        msg("Add at least one recipient in To before saving this draft.")
      )
    case "approval_edit_too_many_recipients":
      return t(msg("Too many recipients. Remove some and try saving again."))
    case "approval_edit_invalid_subject":
      return t(
        msg(
          "The subject can't have line breaks or be that long. Fix it and try saving again."
        )
      )
    default:
      return undefined
  }
}
