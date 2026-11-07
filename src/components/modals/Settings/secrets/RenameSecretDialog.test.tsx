import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SecretMetadata } from "@/api/secrets"
import RenameSecretDialog from "./RenameSecretDialog"

const state = vi.hoisted(() => ({
  user: (): { uid: string } | undefined => ({ uid: "owner" }),
  rename: vi.fn(),
  invalidate: vi.fn(),
  closed: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => state.user() }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
}))
vi.mock("@/api/secrets", () => ({
  renameSecret: (...args: unknown[]) => state.rename(...args),
}))
vi.mock("@/lib/errors", () => ({
  toUserFacingError: () => ({
    title: "Rename failed",
    message: "Choose another name.",
    referenceId: "qa-reference",
  }),
}))
const secret = {
  name: "ORIGINAL",
  scope: "project-a",
  tier: "sealed",
  kind: "opaque",
  accessMode: "ask",
  allowedHosts: [],
  allowedSurfaces: [],
  createdAt: "",
  updatedAt: "",
} satisfies SecretMetadata

beforeEach(() => {
  vi.clearAllMocks()
  state.user = () => ({ uid: "owner" })
  state.rename.mockResolvedValue({ ok: { ...secret, name: "RENAMED" } })
})
afterEach(cleanup)
const prepare = () => {
  render(() => <RenameSecretDialog secret={secret} onClose={state.closed} />)
  flush()
  fireEvent.input(screen.getByLabelText("New name"), {
    target: { value: "renamed" },
  })
  fireEvent.input(screen.getByLabelText("Vault passphrase"), {
    target: { value: "synthetic-passphrase" },
  })
  flush()
}
const submit = () =>
  fireEvent.submit(screen.getByLabelText("New name").closest("form")!)

describe("secure secret rename", () => {
  it("never binds a selected secret to the first account restored later", () => {
    const [user, setUser] = createSignal<{ uid: string }>()
    state.user = user
    prepare()
    submit()
    expect(state.rename).not.toHaveBeenCalled()
    setUser({ uid: "different-restored-owner" })
    flush()
    expect(state.closed).toHaveBeenCalledOnce()
    submit()
    expect(state.rename).not.toHaveBeenCalled()
  })

  it("ignores account changes while the success refresh is pending", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    state.user = user
    let finish!: () => void
    state.invalidate.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    prepare()
    submit()
    await waitFor(() => expect(state.invalidate).toHaveBeenCalledOnce())
    setUser({ uid: "other-owner" })
    flush()
    expect(state.closed).toHaveBeenCalledOnce()
    finish()
    await Promise.resolve()
    flush()
    expect(state.closed).toHaveBeenCalledOnce()
  })
  it("renames within the exact owner and scope, clears the passphrase and exposes no value field", async () => {
    let finish!: (result: unknown) => void
    state.rename.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    prepare()
    expect(screen.queryByLabelText("Value")).toBeNull()
    submit()
    flush()
    expect(state.rename).toHaveBeenCalledWith(
      {
        name: "ORIGINAL",
        newName: "RENAMED",
        scope: "project-a",
        passphrase: "synthetic-passphrase",
      },
      { uid: "owner" }
    )
    expect(screen.getByLabelText("Vault passphrase")).toHaveValue("")
    finish({ ok: { ...secret, name: "RENAMED" } })
    await waitFor(() => expect(state.closed).toHaveBeenCalledOnce())
    expect(state.invalidate).toHaveBeenCalledWith({ queryKey: ["secrets"] })
  })

  it("keeps failure visible in the dialog without leaking the provider error", async () => {
    state.rename.mockResolvedValue({
      err: new Error("private-ciphertext-diagnostic"),
    })
    prepare()
    submit()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose another name."
    )
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "private-ciphertext-diagnostic"
    )
    expect(state.closed).not.toHaveBeenCalled()
  })

  it("does not carry a pending rename into a switched account", async () => {
    const [user, setUser] = createSignal({ uid: "owner" })
    state.user = user
    let finish!: (result: unknown) => void
    state.rename.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    prepare()
    submit()
    expect(state.rename).toHaveBeenCalledOnce()
    setUser({ uid: "other-owner" })
    flush()
    expect(state.closed).toHaveBeenCalledOnce()
    finish({ ok: secret })
    await Promise.resolve()
    flush()
    expect(state.invalidate).not.toHaveBeenCalled()
    expect(state.closed).toHaveBeenCalledOnce()
  })

  it("does nothing when cancelled", () => {
    prepare()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(state.rename).not.toHaveBeenCalled()
    expect(state.closed).toHaveBeenCalledOnce()
  })
})
