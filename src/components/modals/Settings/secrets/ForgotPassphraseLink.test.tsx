/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import PassphraseDialog from "./PassphraseDialog"

vi.mock("@/hooks/useSecrets", () => ({
  useRotatePassphrase: () => ({ mutate: vi.fn(), isPending: false }),
  useRecoverPassphrase: () => ({ mutate: vi.fn(), isPending: false }),
  useReissueRecoveryKit: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

afterEach(() => cleanup())

describe("Forgot passphrase link", () => {
  // The generic passphrase prompt (delete a secret, destroy the vault, …) is
  // where a user discovers they have forgotten it. The way out has to be right
  // there, and it has to land on the recovery code, not on a "current
  // passphrase" box they cannot fill.
  it("opens the recovery-code reset from the passphrase prompt", () => {
    const onCancel = vi.fn()
    render(() => (
      <PassphraseDialog
        open
        title="Delete this secret?"
        description="Enter your passphrase."
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    ))
    expect(screen.queryByLabelText(/Recovery code/i)).toBeNull()
    fireEvent.click(screen.getByTestId("forgot-passphrase-link"))
    const field = screen.getByLabelText(/Recovery code/i)
    expect(field).toBeTruthy()
    expect(screen.queryByLabelText(/^Current passphrase/i)).toBeNull()
    // Stacked above the prompt, not a replacement for it.
    expect(onCancel).not.toHaveBeenCalled()
  })
})
