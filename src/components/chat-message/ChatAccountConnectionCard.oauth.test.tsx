import { createSignal } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { startMCPServerOAuth } from "@/api/mcpServers"
import { setNotificationScope } from "@/components/notifications/notificationList"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { notifyError } from "@/lib/errors/notifyError"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import { toast } from "@/lib/toast"
import {
  ChatAccountConnectionCard,
  type ConnectorAccountAction,
} from "./ChatAccountConnectionCard"

const mocks = vi.hoisted(() => ({ uid: "owner", stop: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : null) }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    data: { servers: [] },
    isSuccess: true,
    isRefetchError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/api/mcpServers", () => ({ startMCPServerOAuth: vi.fn() }))
vi.mock("@/lib/desktop", () => ({ openURLForCurrentPlatform: vi.fn() }))
vi.mock("@/lib/errors/notifyError", () => ({ notifyError: vi.fn() }))
vi.mock("@/lib/oauthCompletionWatch", () => ({
  watchOAuthCompletion: vi.fn(() => mocks.stop),
}))

const serverId = "own/server?second account"
const card = (
  action: ConnectorAccountAction["action"] = "connect",
  id = serverId
): ConnectorAccountAction => ({
  kind: "connector_account_action",
  action,
  app: { source: "mcp", slug: id, name: "Owned MCP", provider: "" },
  mcp: { serverId: id, url: "https://mcp.example/mcp" },
})
const button = () =>
  screen.getByRole("button", { name: /^(Connect|Reconnect) Owned MCP$/ })

describe("chat MCP sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.uid = "owner"
    setNotificationScope("owner")
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    vi.mocked(openURLForCurrentPlatform).mockResolvedValue(undefined)
    vi.mocked(startMCPServerOAuth).mockResolvedValue({
      ok: {
        authorization_url:
          "https://provider.example/authorize?state=owned#consent",
      },
    })
    vi.spyOn(window, "open").mockReturnValue(null)
  })
  afterEach(() => {
    cleanup()
    setNotificationScope("")
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(["connect", "reconnect", "add_account"] as const)(
    "hands the card's own %s row to Ditto web without starting provider OAuth",
    async (action) => {
      render(() => <ChatAccountConnectionCard action={card(action)} />)
      fireEvent.click(button())
      await waitFor(() =>
        expect(openURLForCurrentPlatform).toHaveBeenCalledOnce()
      )
      const url = new URL(vi.mocked(openURLForCurrentPlatform).mock.calls[0][0])
      expect(url.origin).toBe(window.location.origin)
      expect(url.pathname).toBe("/settings/mcp")
      expect(url.searchParams.get("reconnect")).toBe(serverId)
      expect(url.searchParams.get("apiBase")).toMatch(/^https:\/\//)
      expect(startMCPServerOAuth).not.toHaveBeenCalled()
      expect(window.open).not.toHaveBeenCalled()
      expect(watchOAuthCompletion).toHaveBeenCalledOnce()
    }
  )

  it("keeps a pending handoff busy and reports rejection before allowing retry", async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(openURLForCurrentPlatform).mockReturnValueOnce(pending.promise)
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() => expect(button()).toBeDisabled())
    fireEvent.click(button())
    expect(openURLForCurrentPlatform).toHaveBeenCalledOnce()
    const error = new Error("Owned handoff rejected")
    pending.reject(error)
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        error,
        expect.any(Function),
        expect.any(Object)
      )
    )
    expect(watchOAuthCompletion).not.toHaveBeenCalled()
    expect(button()).toBeEnabled()
    fireEvent.click(button())
    await waitFor(() => expect(watchOAuthCompletion).toHaveBeenCalledOnce())
  })

  it.each([false, true])(
    "ignores a late handoff after account scope changes (switch back=%s)",
    async (switchBack) => {
      const pending = Promise.withResolvers<void>()
      vi.mocked(openURLForCurrentPlatform).mockReturnValueOnce(pending.promise)
      render(() => <ChatAccountConnectionCard action={card()} />)
      fireEvent.click(button())
      await waitFor(() => expect(button()).toBeDisabled())
      setNotificationScope("other")
      mocks.uid = "other"
      if (switchBack) {
        setNotificationScope("owner")
        mocks.uid = "owner"
      }
      pending.resolve()
      await waitFor(() => expect(button()).toBeEnabled())
      expect(watchOAuthCompletion).not.toHaveBeenCalled()
      expect(notifyError).not.toHaveBeenCalled()
    }
  )

  it("suppresses a late rejection after switching away and back", async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(openURLForCurrentPlatform).mockReturnValueOnce(pending.promise)
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() => expect(button()).toBeDisabled())
    setNotificationScope("other")
    setNotificationScope("owner")
    pending.reject(new Error("Old account failure"))
    await waitFor(() => expect(button()).toBeEnabled())
    expect(notifyError).not.toHaveBeenCalled()
    expect(watchOAuthCompletion).not.toHaveBeenCalled()
  })

  it("stops an active watcher when its account scope changes", async () => {
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() => expect(watchOAuthCompletion).toHaveBeenCalledOnce())
    const options = vi.mocked(watchOAuthCompletion).mock.calls[0][0]
    setNotificationScope("other")
    expect(options.isComplete()).toBe(false)
    options.refresh()
    expect(mocks.stop).toHaveBeenCalledOnce()
  })

  it("ignores a late rejection after unmount", async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(openURLForCurrentPlatform).mockReturnValueOnce(pending.promise)
    const view = render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() => expect(button()).toBeDisabled())
    view.unmount()
    pending.reject(new Error("Old handoff"))
    await pending.promise.catch(() => {})
    expect(notifyError).not.toHaveBeenCalled()
    expect(watchOAuthCompletion).not.toHaveBeenCalled()
  })

  it("does not watch a replacement server for a previous card's handoff", async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(openURLForCurrentPlatform).mockReturnValueOnce(pending.promise)
    const [action, setAction] = createSignal(card())
    render(() => <ChatAccountConnectionCard action={action()} />)
    fireEvent.click(button())
    await waitFor(() => expect(button()).toBeDisabled())
    setAction(card("connect", "replacement"))
    pending.resolve()
    await waitFor(() => expect(button()).toBeEnabled())
    expect(watchOAuthCompletion).not.toHaveBeenCalled()
  })

  it("does not hand off a signed-out card", () => {
    mocks.uid = ""
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    expect(openURLForCurrentPlatform).not.toHaveBeenCalled()
    expect(startMCPServerOAuth).not.toHaveBeenCalled()
    expect(window.open).not.toHaveBeenCalled()
  })

  it.each([
    'javascript:window.opener.location="https://attacker.invalid"',
    "data:text/html,owned-unsafe-fixture",
    "http://provider.example/authorize",
  ])("refuses the web authorization URL %s without navigating", async (url) => {
    vi.stubGlobal("dittoDesktop", undefined)
    const refused = vi.spyOn(toast, "error").mockReturnValue("owned-refusal")
    const popup = {
      opener: window,
      closed: false,
      location: { href: "about:blank" },
      close: vi.fn(),
    }
    vi.mocked(window.open).mockReturnValue(popup as unknown as Window)
    vi.mocked(startMCPServerOAuth).mockResolvedValue({
      ok: { authorization_url: url },
    })
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() => expect(popup.close).toHaveBeenCalledOnce())
    expect(popup.location.href).toBe("about:blank")
    expect(popup.opener).toBeNull()
    expect(refused).toHaveBeenCalledOnce()
    expect(notifyError).not.toHaveBeenCalled()
    expect(watchOAuthCompletion).not.toHaveBeenCalled()
    expect(startMCPServerOAuth).toHaveBeenCalledExactlyOnceWith(serverId)
    expect(button()).toBeEnabled()
  })

  it("retains the web popup and starts OAuth only for its own server", async () => {
    vi.stubGlobal("dittoDesktop", undefined)
    const popup = {
      opener: window,
      closed: false,
      location: { href: "about:blank" },
      close: vi.fn(),
    }
    vi.mocked(window.open).mockReturnValue(popup as unknown as Window)
    render(() => <ChatAccountConnectionCard action={card()} />)
    fireEvent.click(button())
    await waitFor(() =>
      expect(popup.location.href).toBe(
        "https://provider.example/authorize?state=owned#consent"
      )
    )
    expect(popup.opener).toBeNull()
    expect(startMCPServerOAuth).toHaveBeenCalledExactlyOnceWith(serverId)
    expect(openURLForCurrentPlatform).not.toHaveBeenCalled()
    expect(watchOAuthCompletion).toHaveBeenCalledOnce()
    cleanup()
    expect(mocks.stop).toHaveBeenCalledOnce()
  })
})
