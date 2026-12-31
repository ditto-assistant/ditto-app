import { describe, expect, it } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { toUserFacingError } from "./userFacingError"

const backend = (status: number, code: string, action?: string) =>
  new DittoBackendError({
    status,
    code,
    action,
    message: `internal ${code} detail uid=abc123`,
    ref: `ref-${code}`,
  })

describe("merge error copy", () => {
  it.each([
    [400, "space_merge_invalid", "Choose a Space to merge into"],
    [400, "space_merge_confirm_mismatch", "The name doesn't match"],
    [404, "space_merge_not_found", "This Space isn't available"],
    [400, "space_merge_same_space", "A Space can't merge into itself"],
    [409, "space_merge_encrypted", "Encrypted Spaces can't be merged yet"],
    [409, "space_merge_encrypted_shared", "That Space is shared"],
    [
      409,
      "space_merge_encryption_unavailable",
      "Encrypted Spaces can't be merged right now",
    ],
    [
      409,
      "account_merge_encrypted_target_vault",
      "The account you're keeping needs a vault",
    ],
    [
      409,
      "account_merge_encrypted_target_shared",
      "A Space you chose is shared",
    ],
    [
      409,
      "account_merge_encryption_unavailable",
      "Encrypted Spaces can't be moved right now",
    ],
    [409, "space_merge_team_space", "Team Spaces can't be merged here"],
    [
      409,
      "space_merge_team_encrypted",
      "A team's encryption key protects one of these Spaces",
    ],
    [
      409,
      "space_merge_encryption_unsupported",
      "One of these Spaces can't be merged",
    ],
    [
      409,
      "space_merge_private_chats",
      "Private chats keep this Space from being merged",
    ],
    [
      409,
      "account_merge_private_chats",
      "Private chats keep a Space from moving",
    ],
    [
      409,
      "account_merge_encryption_unsupported",
      "A Space you chose can't take part in the merge",
    ],
    [500, "space_merge_failed", "The merge didn't finish"],
    [400, "account_merge_invalid", "Check where each Space goes"],
    [400, "account_merge_confirm_mismatch", "The email doesn't match"],
    [404, "account_merge_target_not_found", "No Ditto account uses that email"],
    [400, "account_merge_same_account", "An account can't merge into itself"],
    [404, "account_merge_not_found", "This merge request isn't available"],
    [409, "account_merge_in_progress", "A merge is already open"],
    [409, "account_merge_blocked", "This account can't be merged yet"],
    [
      409,
      "account_merge_target_own_storage",
      "That account can't receive files yet",
    ],
    [500, "account_merge_failed", "The merge didn't finish"],
    [409, "space_merge_saving", "Ditto is still saving the latest memories"],
    [409, "space_merge_running", "Ditto is still merging your Spaces"],
    [409, "space_merge_busy", "The merge didn't start"],
    [
      500,
      "space_merge_status_unavailable",
      "The merge's status couldn't be loaded",
    ],
    [
      409,
      "account_merge_saving",
      "Ditto is still saving this account's latest memories",
    ],
    [409, "account_merge_finishing", "A merge is still finishing"],
    [429, "account_merge_too_many", "Too many merges today"],
    [
      409,
      "account_merge_encrypted_target_sovereign",
      "Encrypted Spaces can't move to that account",
    ],
    [
      500,
      "account_merge_status_unavailable",
      "The merge went through, but its status couldn't be loaded",
    ],
    [
      409,
      "account_merge_confirm_private_chats",
      "Confirm that your private chats are deleted",
    ],
    [
      409,
      "graph_transfer_private_chats",
      "Private chats keep this Space from being handed over",
    ],
    [
      409,
      "graph_transfer_stored_files",
      "This Space can't be handed over right now",
    ],
    [
      409,
      "agent_transfer_stored_files",
      "This agent can't be handed over right now",
    ],
    [
      409,
      "company_merge_private_chats",
      "Private chats keep this organization from being merged",
    ],
    [
      409,
      "agent_move_private_memories",
      "Private chats keep this agent from being moved",
    ],
    [
      409,
      "agent_merge_too_many_skills",
      "These agents have too many skills to merge",
    ],
  ])("%s %s reads as %s", (status, code, title) => {
    const ue = toUserFacingError(backend(status, code))
    expect(ue.title).toBe(title)
    expect(ue.code).toBe(code)
    expect(ue.referenceId).toBe(`ref-${code}`)
    // The backend's own wording never reaches the screen.
    expect(`${ue.title} ${ue.message}`).not.toContain("internal")
  })

  // Encryption is one-way: no merge refusal may tell anyone to turn it off.
  it.each([
    "space_merge_encrypted",
    "space_merge_encrypted_shared",
    "space_merge_encryption_unavailable",
    "account_merge_encrypted_target_vault",
    "account_merge_encrypted_target_sovereign",
    "account_merge_encrypted_target_shared",
    "account_merge_encryption_unavailable",
    "space_merge_team_encrypted",
    "space_merge_encryption_unsupported",
    "account_merge_encryption_unsupported",
    "space_merge_private_chats",
    "account_merge_private_chats",
    "account_merge_confirm_private_chats",
    "graph_transfer_private_chats",
    "graph_transfer_stored_files",
    "agent_transfer_stored_files",
    "company_merge_private_chats",
    "agent_move_private_memories",
    "agent_merge_too_many_skills",
  ])("%s never asks to turn encryption off", (code) => {
    const ue = toUserFacingError(backend(409, code))
    expect(`${ue.title} ${ue.message}`.toLowerCase()).not.toMatch(
      /turn (off|their) encryption|turn encryption off|disable encryption/
    )
  })

  // The fix is on the account being kept, so no shortcut opens this account's
  // settings.
  it("sends the vault refusal to the other account without a settings shortcut", () => {
    // Even when a backend still sends update_settings for it.
    for (const action of [undefined, "update_settings"]) {
      const ue = toUserFacingError(
        backend(409, "account_merge_encrypted_target_vault", action)
      )
      expect(ue.action).toBeUndefined()
      expect(ue.message).toContain("Settings › Privacy & security › Secrets")
    }
  })

  // A team's key never moves, and an older kind of encryption never becomes
  // mergeable: retrying would only be refused again.
  it.each([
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
  ])(
    "%s offers no retry, even when the backend says it may be retried",
    (code) => {
      const ue = toUserFacingError(
        new DittoBackendError({
          status: 409,
          code,
          action: "retry",
          retryable: true,
          message: "internal",
          ref: `ref-${code}`,
        })
      )
      expect(ue.action).toBeUndefined()
      expect(ue.retryable).toBe(false)
    }
  )

  it("asks for another Space when one uses an older kind of encryption", () => {
    const ue = toUserFacingError(
      backend(409, "account_merge_encryption_unsupported", "fix_input")
    )
    expect(ue.action).toBe("fix_input")
    expect(ue.retryable).toBe(false)
  })

  // Each says nothing changed and to try again later, so each offers the retry.
  it.each([
    "space_merge_encrypted",
    "space_merge_encryption_unavailable",
    "account_merge_encryption_unavailable",
  ])("%s offers a retry", (code) => {
    const ue = toUserFacingError(backend(409, code))
    expect(ue.action).toBe("retry")
    expect(ue.retryable).toBe(true)
    // Even when a backend sends another action or says it can't be retried:
    // the copy promises a retry, so the button keeps it.
    const stale = toUserFacingError(
      new DittoBackendError({
        status: 409,
        code,
        action: "update_settings",
        retryable: false,
        message: "internal",
        ref: `ref-${code}`,
      })
    )
    expect(stale.action).toBe("retry")
    expect(stale.retryable).toBe(true)
  })

  it.each([
    "space_merge_saving",
    "space_merge_running",
    "account_merge_saving",
    "account_merge_finishing",
  ])("%s asks to wait and try again, without feedback", (code) => {
    const ue = toUserFacingError(backend(409, code))
    expect(ue.action).toBe("wait")
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
  })

  it("tells the user to refresh when the merge committed but status could not be read", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 500,
        code: "account_merge_status_unavailable",
        action: "retry",
        retryable: true,
        message: "internal",
        ref: "ref-status-unavailable",
      })
    )
    expect(ue.title).toBe(
      "The merge went through, but its status couldn't be loaded"
    )
    expect(ue.message).toContain("Refresh")
    expect(ue.action).toBeUndefined()
    expect(ue.retryable).toBe(false)
    expect(ue.reportable).toBe(false)
  })

  it.each([
    "account_merge_finishing",
    "space_merge_running",
    "space_merge_busy",
  ])("pins %s to wait even when backend flags disagree", (code) => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 409,
        code,
        action: "fix_input",
        retryable: false,
        message: "internal",
        ref: "ref-finishing",
      })
    )
    expect(ue.action).toBe("wait")
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
  })

  it("asks for a fix, not feedback, when the input is wrong", () => {
    const ue = toUserFacingError(
      backend(400, "account_merge_confirm_mismatch", "fix_input")
    )
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
  })

  it("offers a retry and feedback when the merge itself failed", () => {
    const ue = toUserFacingError(backend(500, "account_merge_failed", "retry"))
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(true)
    expect(ue.message).toBe(
      "Try again. Anything that already moved stays where it is."
    )
  })

  it("keeps the caller's operation as the title", () => {
    const ue = toUserFacingError(
      backend(409, "account_merge_blocked"),
      undefined,
      {
        operation: "Couldn't start the merge",
      }
    )
    expect(ue.title).toBe("Couldn't start the merge")
    expect(ue.message).toBe(
      "Resolve the items the merge lists, then try again."
    )
  })
})
