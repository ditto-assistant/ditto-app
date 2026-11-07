import { flush } from "solid-js"
import type { User } from "firebase/auth"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import DestroyVaultDialog from "./DestroyVaultDialog"

const mocks = vi.hoisted(() => ({ check: vi.fn(), user: vi.fn() }))
vi.mock("@/api/vaultDestruction", () => ({
  vaultHasEncryptedMemories: mocks.check,
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.user.mockReturnValue({ uid: "vault-owner" })
  mocks.check.mockResolvedValue({ ok: false })
})

function mount(blockedBy?: "memories" | "retained_traffic") {
  const next = vi.fn()
  const change = vi.fn()
  render(() => (
    <DestroyVaultDialog
      open
      blockedBy={blockedBy}
      onClose={vi.fn()}
      onContinue={next}
      onChangePassphrase={change}
    />
  ))
  flush()
  return { next, change }
}

describe("destroy vault dependency dialog", () => {
  it("explains encrypted-memory key loss and offers passphrase recovery instead of destruction", async () => {
    mocks.check.mockResolvedValue({ ok: true })
    const { next, change } = mount()
    await screen.findByText("You can't destroy this vault")
    const dialog = screen.getByTestId("vault-destruction-dialog")
    expect(dialog).toHaveTextContent(
      "Your recovery code cannot restore a deleted vault"
    )
    expect(within(dialog).queryByRole("button", { name: "Destroy" })).toBeNull()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Change passphrase" })
    )
    flush()
    expect(change).toHaveBeenCalledOnce()
    expect(next).not.toHaveBeenCalled()
  })

  it("never proceeds while the check is pending or failed", async () => {
    let resolve!: (result: { err: Error }) => void
    mocks.check.mockReturnValue(
      new Promise((done) => {
        resolve = done
      })
    )
    const { next } = mount()
    expect(
      screen.getByText(/Checking whether encrypted memories/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Destroy" })).toBeNull()
    resolve({ err: new Error("private implementation detail") })
    await screen.findByRole("button", { name: "Try again" })
    expect(screen.queryByText("private implementation detail")).toBeNull()
    expect(next).not.toHaveBeenCalled()
  })

  it("requires confirmation after a successful check", async () => {
    const { next } = mount()
    fireEvent.click(await screen.findByRole("button", { name: "Destroy" }))
    flush()
    expect(next).toHaveBeenCalledOnce()
  })

  it("honors the server refusal when enrollment happened after the check", async () => {
    mount("memories")
    await screen.findByText("You can't destroy this vault")
    expect(mocks.check).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Destroy" })).toBeNull()
  })

  it("discards a late allowed result after switching accounts", async () => {
    const [account, setAccount] = createSignal<User>({ uid: "first" } as User)
    mocks.user.mockImplementation(account)
    let resolveFirst!: (value: { ok: boolean }) => void
    mocks.check
      .mockReturnValueOnce(
        new Promise((done) => {
          resolveFirst = done
        })
      )
      .mockResolvedValue({ ok: true })
    mount()
    setAccount({ uid: "second" } as User)
    flush()
    await screen.findByText("You can't destroy this vault")
    resolveFirst({ ok: false })
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("button", { name: "Destroy" })).toBeNull()
  })
})
