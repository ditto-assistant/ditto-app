import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  mutate: vi.fn(),
  check: vi.fn(),
  release: vi.fn(),
  assertPending: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  enabled: undefined as undefined | (() => boolean),
  uid: "chat-user" as string | undefined,
  graphReady: true,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: mocks.graphReady,
    canWrite: mocks.graphReady,
    kgID: "",
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : undefined) }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useCheckComposioConnection: () => ({ mutate: mocks.check }),
  useConnectComposioApp: (enabled: () => boolean) => {
    mocks.enabled = enabled
    return { mutate: mocks.mutate }
  },
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  releaseComposioAuthorization: mocks.release,
  isComposioAppConnectionPending: () => false,
  assertNoPendingComposioConnection: mocks.assertPending,
}))
vi.mock("@/lib/composioConnectFlow", () => ({
  openComposioConnectPopup: mocks.open,
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))

let popup: {
  closed: boolean
  close: ReturnType<typeof vi.fn>
  location: { href: string }
}
let resolveRequest!: (value: unknown) => void
let rejectRequest!: (error: Error) => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.assertPending.mockReset()
  mocks.mutate.mockReturnValue(
    new Promise((resolve, reject) => {
      resolveRequest = resolve
      rejectRequest = reject
    })
  )
  mocks.uid = "chat-user"
  mocks.graphReady = true
  popup = { closed: false, close: vi.fn(), location: { href: "" } }
  mocks.open.mockReturnValue(popup)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const mount = () =>
  render(() => <ChatComposioConnectButton slug="outlook" name="Outlook" />)
const click = () =>
  fireEvent.click(screen.getByRole("button", { name: "Connect Outlook" }))
const succeed = async (
  redirectUrl = "https://login.microsoftonline.com/authorize"
) => {
  resolveRequest({
    redirectUrl,
    connectedAccountId: "ca-outlook",
  })
  await Promise.resolve()
  flush()
  await Promise.resolve()
}

it("one click reserves OAuth before the request and never navigates the chat", async () => {
  mount()
  expect(mocks.enabled?.()).toBe(false)
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.mutate).not.toHaveBeenCalled()
  const before = window.location.href
  click()
  expect(mocks.open).toHaveBeenCalledWith("outlook", expect.anything())
  expect(mocks.open.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.mutate.mock.invocationCallOrder[0]
  )
  expect(mocks.mutate).toHaveBeenCalledWith({
    slug: "outlook",
    replyTarget: { threadId: "romanee-thread", kgID: "" },
  })
  expect(mocks.enabled?.()).toBe(true)
  await succeed()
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

const desktopAuthorizationURL = "https://connect.composio.dev/link/outlook"
const setDesktopBridge = () => {
  const openExternal = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
  return openExternal
}

it("hands a fresh desktop connection to the browser and keeps tracking its reply", async () => {
  const openExternal = setDesktopBridge()
  mocks.open.mockReturnValue(null)
  mount()
  click()
  expect(mocks.open).not.toHaveBeenCalled()
  expect(openExternal).not.toHaveBeenCalled()
  expect(mocks.mutate).toHaveBeenCalledWith({
    slug: "outlook",
    replyTarget: { threadId: "romanee-thread", kgID: "" },
  })

  await succeed(desktopAuthorizationURL)
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(desktopAuthorizationURL)
  expect(mocks.enabled?.()).toBe(true)
  expect(mocks.release).not.toHaveBeenCalled()
  await vi.waitFor(() => {
    flush()
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-busy")
  })
})

it.each(["web", "desktop"])(
  "starts inbox setup on %s without a chat reply target or a resolved workspace",
  async (platform) => {
    mocks.graphReady = false
    const openExternal = platform === "desktop" ? setDesktopBridge() : null
    const redirectUrl =
      "https://connect.composio.dev/link/gmail?attempt=setup#resume"
    render(() => (
      <ChatComposioConnectButton slug="gmail" name="Gmail" reply={false} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Connect Gmail" }))
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({ slug: "gmail" })
    expect(mocks.enabled?.()).toBe(true)
    expect(mocks.error).not.toHaveBeenCalled()

    resolveRequest({ redirectUrl, connectedAccountId: "ca-gmail" })
    await Promise.resolve()
    if (openExternal) {
      expect(mocks.open).not.toHaveBeenCalled()
      expect(openExternal).toHaveBeenCalledExactlyOnceWith(redirectUrl)
    } else {
      expect(mocks.open).toHaveBeenCalledOnce()
      expect(popup.location.href).toBe(redirectUrl)
    }
  }
)

it("releases the desktop authorization guard if the browser cannot open", async () => {
  const openExternal = setDesktopBridge()
  openExternal.mockResolvedValueOnce({ ok: false })
  mocks.open.mockReturnValue(null)
  mount()
  click()

  await succeed(desktopAuthorizationURL)
  expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
  expect(mocks.error).toHaveBeenCalledWith(
    "Couldn't start the Outlook connection."
  )
  flush()
  click()
  expect(mocks.mutate).toHaveBeenCalledTimes(2)
})

it("does not hand off a desktop authorization after the signed-in account changes", async () => {
  const openExternal = setDesktopBridge()
  mocks.open.mockReturnValue(null)
  mount()
  click()
  mocks.uid = "different-user"

  await succeed(desktopAuthorizationURL)
  expect(openExternal).not.toHaveBeenCalled()
  expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
})

it.each(["valid", "reconnect_required"])(
  "checks only the selected Confluence account after an explicit desktop click (%s)",
  async (status) => {
    const openExternal = setDesktopBridge()
    mocks.open.mockReturnValue(null)
    mocks.check.mockResolvedValue({ status })
    render(() => (
      <ChatComposioConnectButton
        slug="confluence"
        name="Confluence"
        reconnectId="ca-confluence"
        connectionStatus="needs_attention"
      >
        Reconnect Confluence
      </ChatComposioConnectButton>
    ))
    const reconnect = screen.getByRole("button", {
      name: "Reconnect Confluence",
    })
    reconnect.focus()
    fireEvent.click(reconnect)
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
      slug: "confluence",
      connectionId: "ca-confluence",
      verifyReconnect: false,
      replyTarget: { threadId: "romanee-thread", kgID: "" },
    })
    const redirectUrl = "https://connect.composio.dev/link/confluence"
    resolveRequest({ redirectUrl, connectedAccountId: "ca-confluence" })
    const check = await vi.waitFor(() => {
      flush()
      return screen.getByRole("button", { name: "Check Confluence connection" })
    })
    expect(check).toHaveFocus()
    expect(check).toHaveTextContent("Check Confluence connection")
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(redirectUrl)
    expect(mocks.check).not.toHaveBeenCalled()
    fireEvent.click(check)
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({
      slug: "confluence",
      connectionId: "ca-confluence",
    })
    await vi.waitFor(() => {
      flush()
      expect(reconnect).toHaveAccessibleName("Reconnect Confluence")
    })
    if (status === "valid") {
      expect(mocks.success).toHaveBeenCalledWith("Confluence connected.")
    } else {
      expect(mocks.success).not.toHaveBeenCalled()
      expect(mocks.error).toHaveBeenCalledWith(
        "Couldn't reconnect Confluence. Try again."
      )
    }
  }
)

it("does not create a connection when the popup is blocked", () => {
  mocks.open.mockReturnValue(null)
  mount()
  click()
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(mocks.enabled?.()).toBe(false)
  expect(mocks.error).toHaveBeenCalledWith("Allow pop-ups to connect Outlook.")
})

it("closes the reserved popup on failure and allows retry", async () => {
  mount()
  click()
  rejectRequest(new Error("failed"))
  await Promise.resolve()
  flush()
  await Promise.resolve()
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
  async (reason) => {
    mount()
    click()
    if (reason === "closed") popup.closed = true
    else mocks.uid = "different-user"
    await succeed()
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
  expect(mocks.error).toHaveBeenCalledWith("Sign in to connect Outlook.")
})

it("releases the authorization after unmount without cancelling the external flow", async () => {
  const { unmount } = mount()
  click()
  await succeed()
  unmount()
  popup.closed = true
  vi.advanceTimersByTime(1000)
  expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
  expect(popup.close).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it("opens the provider even when unmounted before the request settles", async () => {
  const { unmount } = mount()
  click()
  unmount()
  await succeed()
  expect(popup.location.href).toBe(
    "https://login.microsoftonline.com/authorize"
  )
  popup.closed = true
  vi.advanceTimersByTime(250)
  expect(mocks.release).toHaveBeenCalledWith("chat-user", "ca-outlook")
  expect(vi.getTimerCount()).toBe(0)
})
it("closes a failed reservation even after unmount", async () => {
  const { unmount } = mount()
  click()
  unmount()
  rejectRequest(new Error("failed"))
  await Promise.resolve()
  flush()
  await Promise.resolve()
  expect(popup.close).toHaveBeenCalledTimes(1)
})
it("explains an overlapping authorization without opening another window", () => {
  mocks.assertPending.mockImplementation(() => {
    throw new Error("pending")
  })
  mount()
  click()
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(mocks.error).toHaveBeenCalledWith(
    "Finish the current account connection before adding another."
  )
})
it("bounds the popup observer lifetime", async () => {
  const { unmount } = mount()
  click()
  await succeed()
  unmount()
  vi.advanceTimersByTime(15 * 60_000)
  expect(vi.getTimerCount()).toBe(0)
  expect(popup.close).not.toHaveBeenCalled()
})

it("keeps keyboard focus on the tile when it becomes a receipt or an action", async () => {
  const [status, setStatus] = createSignal("available")
  render(() => (
    <ChatComposioConnectButton
      slug="outlook"
      name="Outlook"
      connectionStatus={status()}
    />
  ))
  const button = screen.getByRole("button", { name: "Connect Outlook" })
  button.focus()
  fireEvent.click(button)
  expect(button).toHaveAttribute("aria-disabled", "true")
  // Native disabled buttons blur in a real browser before the status handoff.
  expect(button).not.toBeDisabled()
  expect(button).toHaveFocus()
  setStatus("connecting")
  await Promise.resolve()
  flush()
  await Promise.resolve()
  expect(
    screen.getByRole("group", { name: "Outlook: connecting" })
  ).toHaveFocus()
  setStatus("connected")
  flush()
  await Promise.resolve()
  expect(
    screen.getByRole("group", { name: "Outlook, connected" })
  ).toHaveFocus()
  setStatus("available")
  await Promise.resolve()
  flush()
  await Promise.resolve()
  expect(screen.getByRole("button", { name: "Connect Outlook" })).toHaveFocus()
})
it("does not move draft focus when a tile status changes", async () => {
  const [status, setStatus] = createSignal("available")
  render(() => (
    <>
      <ChatComposioConnectButton
        slug="outlook"
        name="Outlook"
        connectionStatus={status()}
      />
      <textarea aria-label="Draft" />
    </>
  ))
  const draft = screen.getByRole("textbox", { name: "Draft" })
  draft.focus()
  setStatus("connecting")
  await Promise.resolve()
  flush()
  await Promise.resolve()
  expect(draft).toHaveFocus()
})
