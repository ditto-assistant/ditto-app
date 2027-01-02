import { msg, type TranslateFn } from "@/i18n"
import type { UserFacingError } from "./userFacingError"

type Verdict = Omit<
  UserFacingError,
  "code" | "status" | "referenceId" | "technical"
>

const fix = (title: string, message: string): Verdict => ({
  title,
  message,
  action: "fix_input",
  retryable: false,
  reportable: false,
})

const refused = (title: string, message: string): Verdict => ({
  title,
  message,
  retryable: false,
  reportable: false,
})

// Nothing is wrong: the merge only has to wait a moment, then can run.
const wait = (title: string, message: string): Verdict => ({
  title,
  message,
  action: "wait",
  retryable: true,
  reportable: false,
})

// Encryption could not be arranged this time; nothing changed, and trying
// again later can work.
const unavailable = (title: string, message: string): Verdict => ({
  title,
  message,
  action: "retry",
  retryable: true,
  reportable: false,
})

// Also what a failed retry of the finishing step answers, after the data
// has moved, so it doesn't claim nothing changed.
const failed = (t: TranslateFn): Verdict => ({
  title: t(msg("The merge didn't finish")),
  message: t(msg("Try again. Anything that already moved stays where it is.")),
  action: "retry",
  retryable: true,
  reportable: true,
})

/**
 * Merge refusals whose verdict the backend's action and retry flag may not
 * change, because the copy states what the person can do:
 * - final ones offer no action: the vault belongs to the account being kept
 *   (usually not the one signed in), a team's key never moves, and an older
 *   kind of encryption never becomes mergeable;
 * - "try again later" ones keep their retry, so the button matches the copy.
 */
export const PINNED_MERGE_VERDICTS: ReadonlySet<string> = new Set([
  "account_merge_encrypted_target_vault",
  "account_merge_encrypted_target_sovereign",
  "account_merge_too_many",
  "space_merge_team_encrypted",
  "space_merge_encryption_unsupported",
  "space_merge_private_chats",
  "account_merge_private_chats",
  "account_merge_confirm_private_chats",
  "graph_transfer_private_chats",
  "graph_transfer_stored_files",
  "agent_transfer_stored_files",
  "company_merge_private_chats",
  "agent_move_private_memories",
  "agent_merge_too_many_skills",
  "space_merge_encrypted",
  "space_merge_encryption_unavailable",
  "account_merge_encryption_unavailable",
  "account_merge_status_unavailable",
  "space_merge_status_unavailable",
  "space_merge_running",
  "space_merge_busy",
  "account_merge_finishing",
])

/**
 * Space merge (DITTO-2669) and account merge (DITTO-2670) refusals. Copy is
 * fixed per code; the backend's message is never shown. Every refusal leaves
 * both sides as they were, which the failure copy says.
 */
export function mergeRefusal(
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "space_merge_invalid":
      return fix(
        t(msg("Choose a Space to merge into")),
        t(msg("Pick another Space, then try again."))
      )
    case "space_merge_confirm_mismatch":
      return fix(
        t(msg("The name doesn't match")),
        t(msg("Type the Space's name exactly as shown."))
      )
    case "space_merge_not_found":
      return refused(
        t(msg("This Space isn't available")),
        t(msg("It may have been deleted, or it isn't yours to merge."))
      )
    case "space_merge_same_space":
      return fix(
        t(msg("A Space can't merge into itself")),
        t(msg("Choose a different Space to merge into."))
      )
    // Older backends refused encrypted Spaces with this code. Encryption
    // can't be turned off, so the copy never asks for that.
    case "space_merge_encrypted":
      return unavailable(
        t(msg("Encrypted Spaces can't be merged yet")),
        t(
          msg(
            "Ditto is being updated to merge encrypted Spaces. Nothing was changed. Try again in a little while."
          )
        )
      )
    case "space_merge_encrypted_shared":
      return fix(
        t(msg("That Space is shared")),
        t(
          msg(
            "Merging an encrypted Space into it would encrypt it, and encrypted Spaces can't be shared. Stop sharing it first, or choose another Space."
          )
        )
      )
    case "space_merge_encryption_unavailable":
      return unavailable(
        t(msg("Encrypted Spaces can't be merged right now")),
        t(msg("Nothing was changed. Try again later."))
      )
    // An older kind of encryption that only its owner can open: no merge can
    // carry it, so there is nothing to retry.
    case "space_merge_encryption_unsupported":
      return refused(
        t(msg("One of these Spaces can't be merged")),
        t(msg("It uses an older kind of encryption that can't be merged."))
      )
    // Private chats keep their memories beside the Space, and those don't move.
    case "space_merge_private_chats":
      return refused(
        t(msg("Private chats keep this Space from being merged")),
        t(
          msg(
            "The memories from its private chats can't move to another Space yet. Nothing was changed."
          )
        )
      )
    case "account_merge_private_chats":
      return refused(
        t(msg("Private chats keep a Space from moving")),
        t(
          msg(
            "The memories from private chats in one of its Spaces can't move to another account yet. Nothing was changed."
          )
        )
      )
    // The backend found private chats the preview hadn't listed yet, or this
    // app is too old to have asked.
    case "account_merge_confirm_private_chats":
      return refused(
        t(msg("Confirm that your private chats are deleted")),
        t(
          msg(
            "This merge deletes your private chats in other people's Spaces. Tick the box that says so, then try again. If you don't see it, update the app or use Ditto on the web. Nothing was changed."
          )
        )
      )
    // Handing a Space to another person, not a merge, but the same reason.
    case "graph_transfer_private_chats":
      return refused(
        t(msg("Private chats keep this Space from being handed over")),
        t(
          msg(
            "The memories from its private chats can't move to a new owner yet. Nothing was changed."
          )
        )
      )
    // Files stay with the previous owner until a handover can copy them.
    case "graph_transfer_stored_files":
      return refused(
        t(msg("This Space can't be handed over right now")),
        t(
          msg(
            "Handing a Space to another person isn't possible at the moment. Nothing was changed."
          )
        )
      )
    case "agent_transfer_stored_files":
      return refused(
        t(msg("This agent can't be handed over right now")),
        t(
          msg(
            "Handing an agent to another person isn't possible at the moment. Nothing was changed."
          )
        )
      )
    // Moving or merging an agent into another Space.
    case "agent_move_private_memories":
      return refused(
        t(msg("Private chats keep this agent from being moved")),
        t(
          msg(
            "The memories from its private chats can't move to another Space yet. Nothing was changed."
          )
        )
      )
    case "agent_merge_too_many_skills":
      return refused(
        t(msg("These agents have too many skills to merge")),
        t(
          msg(
            "One agent can't hold them all. Remove some skills from either agent, then merge again. Nothing was changed."
          )
        )
      )
    case "company_merge_private_chats":
      return refused(
        t(msg("Private chats keep this organization from being merged")),
        t(
          msg(
            "The memories from private chats in its main Space can't move yet. Nothing was changed."
          )
        )
      )
    case "space_merge_saving":
      return wait(
        t(msg("Ditto is still saving the latest memories")),
        t(msg("Wait a minute for them to finish saving, then try again."))
      )
    case "space_merge_running":
      return wait(
        t(msg("Ditto is still merging your Spaces")),
        t(
          msg(
            "A large Space can take several minutes. It finishes on its own, even if you close Ditto."
          )
        )
      )
    // A transfer, a delete or an account merge holds one of the Spaces.
    case "space_merge_busy":
      return wait(
        t(msg("The merge didn't start")),
        t(msg("Nothing was changed. Try again later."))
      )
    case "space_merge_status_unavailable":
      return refused(
        t(msg("The merge's status couldn't be loaded")),
        t(msg("Refresh the page to see whether your Spaces were merged."))
      )
    case "account_merge_saving":
      return wait(
        t(msg("Ditto is still saving this account's latest memories")),
        t(msg("Wait a minute for them to finish saving, then try again."))
      )
    case "account_merge_finishing":
      return wait(
        t(msg("A merge is still finishing")),
        t(
          msg(
            "Wait for the account merge to finish before deleting this account."
          )
        )
      )
    case "account_merge_status_unavailable":
      return refused(
        t(msg("The merge went through, but its status couldn't be loaded")),
        t(msg("Refresh the page to see the updated merge status."))
      )
    case "space_merge_team_space":
      return refused(
        t(msg("Team Spaces can't be merged here")),
        t(msg("Only Spaces you own yourself can be merged."))
      )
    // A team's retained-traffic key never moves, so waiting won't help.
    case "space_merge_team_encrypted":
      return refused(
        t(msg("A team's encryption key protects one of these Spaces")),
        t(
          msg(
            "That key belongs to the team and doesn't move, so these Spaces can't be merged."
          )
        )
      )
    case "space_merge_failed":
    case "account_merge_failed":
      return failed(t)
    case "account_merge_invalid":
      return fix(
        t(msg("Check where each Space goes")),
        t(
          msg(
            "One of the Space choices is no longer valid. Go back, review them, then try again."
          )
        )
      )
    case "account_merge_confirm_mismatch":
      return fix(
        t(msg("The email doesn't match")),
        t(msg("Type the email of the account being merged exactly as shown."))
      )
    case "account_merge_target_not_found":
      return fix(
        t(msg("No Ditto account uses that email")),
        t(
          msg(
            "Check the email, or sign in to that account on this device and choose it."
          )
        )
      )
    case "account_merge_same_account":
      return fix(
        t(msg("An account can't merge into itself")),
        t(msg("Choose a different account."))
      )
    case "account_merge_not_found":
      return refused(
        t(msg("This merge request isn't available")),
        t(msg("It expired or was cancelled. Start a new merge."))
      )
    case "account_merge_in_progress":
      return refused(
        t(msg("A merge is already open")),
        t(
          msg(
            "Finish or cancel the open merge request in Settings › Account first."
          )
        )
      )
    case "account_merge_too_many":
      return refused(
        t(msg("Too many merges today")),
        t(
          msg(
            "This account has started several merges today. Try again tomorrow."
          )
        )
      )
    case "account_merge_target_own_storage":
      return refused(
        t(msg("That account can't receive files yet")),
        t(
          msg(
            "It stores files in its own storage bucket. Disconnect the bucket in its Settings › Privacy & security › Private storage, then try again."
          )
        )
      )
    case "account_merge_blocked":
      return refused(
        t(msg("This account can't be merged yet")),
        t(msg("Resolve the items the merge lists, then try again."))
      )
    // The vault belongs to the account being kept, which is often not the one
    // signed in when this is refused, so no settings shortcut is offered: it
    // would open this account's settings.
    case "account_merge_encrypted_target_vault":
      return refused(
        t(msg("The account you're keeping needs a vault")),
        t(
          msg(
            "Encrypted Spaces stay encrypted, so that account needs a vault to keep their keys. Sign in to it, set one up in Settings › Privacy & security › Secrets, then try again."
          )
        )
      )
    case "account_merge_encrypted_target_sovereign":
      return refused(
        t(msg("Encrypted Spaces can't move to that account")),
        t(
          msg(
            "It has a Sovereign Vault, so Ditto can't keep the keys of your encrypted Spaces there. Choose a different account to keep."
          )
        )
      )
    case "account_merge_encrypted_target_shared":
      return fix(
        t(msg("A Space you chose is shared")),
        t(
          msg(
            "An encrypted Space would merge into it and encrypt it, and encrypted Spaces can't be shared. Stop sharing that Space, or move the encrypted Space as a Space of its own."
          )
        )
      )
    case "account_merge_encryption_unavailable":
      return unavailable(
        t(msg("Encrypted Spaces can't be moved right now")),
        t(msg("Nothing was changed. Try again later."))
      )
    case "account_merge_encryption_unsupported":
      return fix(
        t(msg("A Space you chose can't take part in the merge")),
        t(
          msg(
            "It uses an older kind of encryption that can't be merged. Choose a different Space for it."
          )
        )
      )
    default:
      return undefined
  }
}
