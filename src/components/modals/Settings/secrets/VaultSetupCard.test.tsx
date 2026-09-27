/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import VaultSetupCard from "./VaultSetupCard"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
}))

vi.mock("@/hooks/useSecrets", () => ({
  useSetupVault: () => ({
    mutate: mocks.mutate,
    get isPending() {
      return mocks.isPending
    },
  }),
}))

afterEach(() => {
  cleanup()
  mocks.mutate.mockReset()
  mocks.isPending = false
})

/** Fill both passphrase fields and submit; resolve the mutation with `code`. */
function createVault(code: string) {
  mocks.mutate.mockImplementation(
    (
      _p: string,
      opts?: { onSuccess?: (r: { recoveryCode: string }) => void }
    ) => opts?.onSuccess?.({ recoveryCode: code })
  )
  const pass = "correct horse battery staple"
  fireEvent.input(screen.getByLabelText(/Choose a passphrase/i), {
    target: { value: pass },
  })
  fireEvent.input(screen.getByLabelText(/Confirm passphrase/i), {
    target: { value: pass },
  })
  fireEvent.click(screen.getByRole("button", { name: /Create vault/i }))
}

describe("VaultSetupCard", () => {
  // A password manager holding the passphrase is the likeliest defence against
  // an unrecoverable loss, so both fields invite one to generate and save it.
  it("lets a password manager generate and store the passphrase", () => {
    render(() => <VaultSetupCard onCreated={vi.fn()} />)

    for (const field of [
      screen.getByLabelText(/Choose a passphrase/i),
      screen.getByLabelText(/Confirm passphrase/i),
    ]) {
      expect(field.getAttribute("autocomplete")).toBe("new-password")
    }
  })

  // The recovery code is shown exactly once. Continue stays disabled until the
  // user has said BOTH that they saved it and that they understand what losing
  // it with the passphrase costs — either alone is not informed consent.
  it("will not continue past the recovery code until both acknowledgements are ticked", () => {
    const onCreated = vi.fn()
    const onShown = vi.fn()
    render(() => (
      <VaultSetupCard onCreated={onCreated} onRecoveryCodeShown={onShown} />
    ))
    createVault("RECOVER-ME-1234")

    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      "RECOVER-ME-1234"
    )
    expect(onShown).toHaveBeenCalledTimes(1)
    // Says what is really lost — the ability to unlock the vault, and what is
    // sealed in it — without claiming encrypted memories become unreadable.
    const loss = screen.getByText(/can't unlock my vault again/i)
    expect(loss.textContent).toMatch(
      /Encrypted memories stay readable in Ditto/
    )
    expect(loss.textContent).toMatch(/anything I sealed in my vault is gone/)
    expect(screen.queryByText(/not even Ditto/i)).toBeNull()

    const next = screen.getByRole("button", { name: /Continue/i })
    expect(next.hasAttribute("disabled")).toBe(true)

    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    expect(next.hasAttribute("disabled")).toBe(true)

    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    expect(next.hasAttribute("disabled")).toBe(false)

    fireEvent.click(next)
    expect(onCreated).toHaveBeenCalledTimes(1)
    // Gone from the screen once acknowledged: it is not shown twice.
    expect(screen.queryByTestId("secrets-recovery-code")).toBeNull()
  })

  it("does not submit a passphrase shorter than the backend's floor", () => {
    render(() => <VaultSetupCard onCreated={vi.fn()} />)
    fireEvent.input(screen.getByLabelText(/Choose a passphrase/i), {
      target: { value: "short" },
    })
    fireEvent.input(screen.getByLabelText(/Confirm passphrase/i), {
      target: { value: "short" },
    })

    const create = screen.getByRole("button", { name: /Create vault/i })
    expect(create.hasAttribute("disabled")).toBe(true)
    expect(screen.getByText(/at least 12 characters/i)).toBeTruthy()
  })

  // The form, and the button that had focus, is replaced by the recovery
  // card. Without moving focus a screen reader announces nothing at all.
  it("moves focus to the recovery kit when it appears", async () => {
    render(() => <VaultSetupCard onCreated={vi.fn()} />)
    createVault("RECOVER-ME-1234")
    await Promise.resolve()
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: /Save your recovery kit/i })
    )
  })

  // The code on screen is the only copy. Leaving the page before Continue
  // must be confirmed; after Continue it must not be.
  it("asks before the page unloads while the only copy is on screen", () => {
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    render(() => <VaultSetupCard onCreated={vi.fn()} />)
    expect(unload()).toBe(false)
    createVault("RECOVER-ME-1234")
    expect(unload()).toBe(true)
    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }))
    expect(unload()).toBe(false)
  })
})

describe("VaultSetupCard copy", () => {
  // Wrong passphrases now lock the vault. Telling users there is "no attempt
  // limit" was false, and it undercut the lockout's own messaging.
  it("does not claim there is no attempt limit", () => {
    render(() => <VaultSetupCard onCreated={vi.fn()} />)
    fireEvent.input(screen.getByLabelText(/Choose a passphrase/i), {
      target: { value: "short" },
    })
    expect(screen.getByText(/at least 12 characters/i)).toBeTruthy()
    expect(document.body.textContent ?? "").not.toMatch(/attempt limit/i)
  })
})
