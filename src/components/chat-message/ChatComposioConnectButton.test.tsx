import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  mutate: vi.fn(),
  release: vi.fn(),
  error: vi.fn(),
  enabled: undefined as undefined | (() => boolean),
  uid: "chat-user" as string | undefined,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : undefined) }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useConnectComposioApp: (enabled: () => boolean) => {
    mocks.enabled = enabled
    return { mutate: mocks.mutate }
  },
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  releaseComposioAuthorization: mocks.release,
}))
vi.mock("@/lib/composioConnectFlow", () => ({
  openComposioConnectPopup: mocks.open,
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }))

let popup: {
  closed: boolean
  close: ReturnType<typeof vi.fn>
  location: { href: string }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.uid = "chat-user"
  popup = { closed: false, close: vi.fn(), location: { href: "" } }
  mocks.open.mockReturnValue(popup)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const mount = () =>
  render(() => <ChatComposioConnectButton slug="outlook" name="Outlook" />)
const click = () =>
  fireEvent.click(screen.getByRole("button", { name: "Connect Outlook" }))
const succeed = () =>
  mocks.mutate.mock.calls[0][1].onSuccess({
    redirectUrl: "https://login.microsoftonline.com/authorize",
    connectedAccountId: "ca-outlook",
  })

it("one click reserves OAuth before the request and never navigates the chat", () => {
  mount()
  expect(mocks.enabled?.()).toBe(false)
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.mutate).not.toHaveBeenCalled()
  const before = window.location.href
  click()
  expect(mocks.open).toHaveBeenCalledWith("outlook")
  expect(mocks.open.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.mutate.mock.invocationCallOrder[0]
  )
  expect(mocks.mutate).toHaveBeenCalledWith(
    { slug: "outlook" },
    expect.any(Object)
  )
  expect(mocks.enabled?.()).toBe(true)
  succeed()
  expect(popup.location.href).toBe(
    "https://login.microsoftonline.com/authorize"
  )
  expect(window.location.href).toBe(before)
  expect(screen.queryByRole("link")).toBeNull()
  click()
  expect(mocks.mutate).toHaveBeenCalledTimes(1)
  popup.closed = true
  vi.advanceTimersByTime(250)
  expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
  expect(screen.getByRole("button")).toBeEnabled()
})

it("does not create a connection when the popup is blocked", () => {
  mocks.open.mockReturnValue(null)
  mount()
  click()
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(mocks.enabled?.()).toBe(false)
  expect(mocks.error).toHaveBeenCalledWith("Allow pop-ups to connect Outlook.")
})

it("closes the reserved popup on failure and allows retry", () => {
  mount()
  click()
  mocks.mutate.mock.calls[0][1].onError(new Error("failed"))
  expect(popup.close).toHaveBeenCalledTimes(1)
  expect(mocks.error).toHaveBeenCalledWith(
    "Couldn't start the Outlook connection."
  )
  expect(screen.getByRole("button")).toBeEnabled()
  click()
  expect(mocks.mutate).toHaveBeenCalledTimes(2)
})

it.each(["closed", "account-switch"])(
  "does not navigate a stale authorization window: %s",
  (reason) => {
    mount()
    click()
    if (reason === "closed") popup.closed = true
    else mocks.uid = "different-user"
    succeed()
    expect(popup.location.href).toBe("")
    expect(popup.close).toHaveBeenCalled()
    expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
  }
)

it("requires a signed-in account before opening authorization", () => {
  mocks.uid = undefined
  mount()
  click()
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.mutate).not.toHaveBeenCalled()
})

it("cleans up its popup observer without cancelling the external flow", () => {
  const { unmount } = mount()
  click()
  succeed()
  unmount()
  popup.closed = true
  vi.advanceTimersByTime(1000)
  expect(mocks.release).not.toHaveBeenCalled()
  expect(popup.close).not.toHaveBeenCalled()
})
