import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
// Loaded up front: the first load takes longer than the queries wait.
import "@/components/auth/ConfirmIdentityDialog"
import { ConfirmIdentityHost } from "@/components/auth/ConfirmIdentityHost"
import { ConfirmCancelledError, withConfirmation } from "@/lib/confirmIdentity"
import { DittoHTTPError } from "@/types/errors"

type FakeUser = {
  uid: string
  email: string | null
  displayName?: string
  providerData: { providerId: string }[]
}
const mocks = vi.hoisted(() => ({
  current: null as unknown,
  reauthenticateUser: vi.fn(),
  canConfirmWithPasskey: vi.fn(),
  requestPasskeyConfirmationProof: vi.fn(),
}))
vi.mock("@/lib/firebase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/firebase")>()),
  getActiveAuth: () => ({ currentUser: mocks.current }),
}))
vi.mock("@/lib/authCredentials", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/authCredentials")>()),
  reauthenticateUser: mocks.reauthenticateUser,
}))

vi.mock("@/api/passkeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/passkeys")>()),
  canConfirmWithPasskey: mocks.canConfirmWithPasskey,
  requestPasskeyConfirmationProof: mocks.requestPasskeyConfirmationProof,
}))

const user = (...ids: string[]): FakeUser => ({
  uid: "a",
  email: ids.length ? "person@example.com" : null,
  providerData: ids.map((providerId) => ({ providerId })),
})
const step = () => {
  let calls = 0
  return vi.fn(async () => {
    if (calls++ === 0)
      throw new DittoHTTPError(428, "HTTP 428", {
        payload: { code: "recent_sign_in_required" },
      })
    return "done"
  })
}
const show = () => render(() => <ConfirmIdentityHost />)

beforeEach(() => {
  mocks.reauthenticateUser.mockReset()
  mocks.reauthenticateUser.mockImplementation(async (u) => u)
  mocks.canConfirmWithPasskey.mockReset()
  mocks.canConfirmWithPasskey.mockResolvedValue(false)
  mocks.requestPasskeyConfirmationProof.mockReset()
})
afterEach(cleanup)

describe("ConfirmIdentityHost", () => {
  it("takes the password, then finishes the step", async () => {
    mocks.current = user("password")
    show()
    expect(screen.queryByTestId("confirm-identity")).toBeNull()
    const run = step()
    const result = withConfirmation("account:merge", run)
    expect(await screen.findByText(/person@example.com/)).toBeVisible()
    await fireEvent.input(screen.getByLabelText("Password"), {
      target: { value: "synthetic" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await expect(result).resolves.toBe("done")
    expect(mocks.reauthenticateUser).toHaveBeenCalledWith(mocks.current, {
      kind: "password",
      password: "synthetic",
    })
    await waitFor(() =>
      expect(screen.queryByTestId("confirm-identity")).toBeNull()
    )
  })

  it("stays open after a wrong password", async () => {
    mocks.current = user("password")
    mocks.reauthenticateUser.mockRejectedValueOnce(
      Object.assign(new Error("no"), { code: "auth/wrong-password" })
    )
    show()
    const run = step()
    const result = withConfirmation("account:merge", run)
    await fireEvent.input(await screen.findByLabelText("Password"), {
      target: { value: "wrong" },
    })
    const button = screen.getByRole("button", { name: "Continue" })
    await fireEvent.click(button)
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement()
    expect(run).toHaveBeenCalledOnce()
    await fireEvent.click(button)
    await expect(result).resolves.toBe("done")
  })

  it("offers each provider, and the wallet to accounts without one", async () => {
    mocks.current = user("google.com", "github.com")
    show()
    const first = withConfirmation("account:merge", step())
    await screen.findByRole("button", { name: /Google/ })
    expect(screen.queryByLabelText("Password")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: /GitHub/ }))
    await expect(first).resolves.toBe("done")

    mocks.current = user()
    const second = withConfirmation("account:merge", step())
    await fireEvent.click(await screen.findByRole("button", { name: /wallet/ }))
    await expect(second).resolves.toBe("done")
    expect(mocks.reauthenticateUser).toHaveBeenLastCalledWith(mocks.current, {
      kind: "bittensor",
    })
  })

  it("takes a passkey for this step and account", async () => {
    mocks.current = user("password")
    // Another account on this device that has nothing else to confirm with.
    const other = { ...user("phone"), uid: "b" }
    mocks.canConfirmWithPasskey.mockResolvedValue(true)
    mocks.requestPasskeyConfirmationProof
      .mockResolvedValueOnce({
        err: Object.assign(new Error("no"), { name: "NotAllowedError" }),
      })
      .mockResolvedValueOnce({ ok: "proof" })
    show()
    const run = step()
    const result = withConfirmation("account:merge", run, other as never)
    const button = await screen.findByRole("button", { name: /passkey/ })
    expect(screen.queryByText(/can't be confirmed here/)).toBeNull()
    await fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled/)
    expect(run).toHaveBeenCalledOnce()
    await fireEvent.click(button)
    await expect(result).resolves.toBe("done")
    expect(mocks.requestPasskeyConfirmationProof).toHaveBeenCalledWith(
      "account:merge",
      other,
      expect.any(AbortSignal)
    )
    expect(run).toHaveBeenLastCalledWith(other, "proof")
    expect(mocks.reauthenticateUser).not.toHaveBeenCalled()
  })

  it("stops the passkey prompt when the window closes", async () => {
    mocks.current = user("password")
    mocks.canConfirmWithPasskey.mockResolvedValue(true)
    mocks.requestPasskeyConfirmationProof.mockReturnValue(new Promise(() => {}))
    show()
    const result = withConfirmation("account:merge", step())
    const cancelled = expect(result).rejects.toThrow(ConfirmCancelledError)
    await fireEvent.click(
      await screen.findByRole("button", { name: /passkey/ })
    )
    const signal = mocks.requestPasskeyConfirmationProof.mock.lastCall?.[2]
    expect(signal.aborted).toBe(false)
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await cancelled
    await waitFor(() => expect(signal.aborted).toBe(true))
  })

  it("doesn't say an account can't be confirmed before it knows", async () => {
    mocks.current = user("password")
    let loaded = (_available: boolean) => {}
    mocks.canConfirmWithPasskey.mockReturnValue(
      new Promise((resolve) => (loaded = resolve))
    )
    show()
    const other = { ...user("phone"), uid: "b" }
    const result = withConfirmation("account:merge", step(), other as never)
    const cancelled = expect(result).rejects.toThrow(ConfirmCancelledError)
    await screen.findByTestId("confirm-identity")
    expect(screen.queryByText(/can't be confirmed here/)).toBeNull()
    loaded(false)
    expect(await screen.findByText(/can't be confirmed here/)).toBeVisible()
    cleanup()
    await cancelled
  })

  it("ignores a late answer to a question that was replaced", async () => {
    mocks.current = user("google.com")
    let late = (_user: unknown) => {}
    mocks.reauthenticateUser.mockImplementationOnce(
      () => new Promise((resolve) => (late = resolve))
    )
    show()
    const run = step()
    const first = withConfirmation("account:merge", run)
    const cancelled = expect(first).rejects.toThrow(ConfirmCancelledError)
    await fireEvent.click(await screen.findByRole("button", { name: /Google/ }))
    const second = withConfirmation("account:merge", step())
    await cancelled
    late(mocks.current)
    // The second question is still there and still answers.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Google/ })).toBeEnabled()
    )
    expect(run).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: /Google/ }))
    await expect(second).resolves.toBe("done")
  })

  it("says what to do when nothing can confirm the account", async () => {
    mocks.current = user("password")
    const other = { ...user("phone"), uid: "b" }
    show()
    const result = withConfirmation("account:merge", step(), other as never)
    const cancelled = expect(result).rejects.toThrow(ConfirmCancelledError)
    expect(await screen.findByText(/can't be confirmed here/)).toBeVisible()
    expect(screen.queryByLabelText("Password")).toBeNull()
    cleanup()
    await cancelled
  })

  it("cancels an open question when it goes away", async () => {
    mocks.current = user("google.com")
    const { unmount } = show()
    const result = withConfirmation("account:merge", step())
    const cancelled = expect(result).rejects.toThrow(ConfirmCancelledError)
    await screen.findByTestId("confirm-identity")
    unmount()
    await cancelled
  })
})
