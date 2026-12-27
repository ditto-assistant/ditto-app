import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import { DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE } from "@/lib/discordOAuth"
import { useDiscordOAuth } from "./useDiscord"

const mocks = vi.hoisted(() => ({
  deleteDiscordInstall: vi.fn(),
  exchangeDiscordCode: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
}))
vi.mock("@capacitor/app", () => ({ App: {} }))
vi.mock("@capacitor/inappbrowser", () => ({
  DefaultWebViewOptions: {},
  InAppBrowser: {},
  iOSViewStyle: {},
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/lib/connectorOAuth", () => ({ isBundledDesktopOrigin: () => false }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/api/discord", () => ({
  deleteDiscordInstall: mocks.deleteDiscordInstall,
  exchangeDiscordCode: mocks.exchangeDiscordCode,
  getDiscordAuthURL: async () => ({
    url: "https://discord.com/oauth2/authorize",
    state: "state-1",
  }),
  getDiscordStatus: vi.fn(),
}))

describe("useDiscordOAuth errors", () => {
  const backendText = "pq: duplicate key value violates unique constraint"

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(toast, "error").mockReturnValue("")
    vi.spyOn(toast, "info").mockReturnValue("")
    vi.spyOn(window, "open").mockReturnValue({
      close: vi.fn(),
      closed: false,
    } as unknown as Window)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  function renderOAuth() {
    let oauth!: ReturnType<typeof useDiscordOAuth>
    const Harness = () => {
      oauth = useDiscordOAuth()
      return null
    }
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <Harness />
      </QueryClientProvider>
    ))
    return oauth
  }

  function callback(data: Record<string, string | null>) {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: { type: DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE, ...data },
      })
    )
  }

  it("hands a failed exchange to notifyError instead of showing its text", async () => {
    const failure = new Error(backendText)
    mocks.exchangeDiscordCode.mockRejectedValue(failure)
    const oauth = renderOAuth()
    await oauth.connect()
    callback({ code: "c", error: null, state: "state-1" })

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        failure,
        expect.any(Function),
        expect.objectContaining({ operation: "Couldn't connect Discord" })
      )
    )
    expect(toast.error).not.toHaveBeenCalled()
    await waitFor(() => expect(oauth.isConnecting()).toBe(false))
  })

  it("treats Cancel on Discord's page as a choice, not a failure", async () => {
    const oauth = renderOAuth()
    await oauth.connect()
    callback({ code: null, error: "access_denied", state: "state-1" })

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith("Authorization was cancelled.")
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("hands a failed removal to notifyError", async () => {
    const failure = new Error(backendText)
    mocks.deleteDiscordInstall.mockRejectedValue(failure)
    await renderOAuth().disconnect("install-1")

    expect(mocks.notifyError).toHaveBeenCalledWith(
      failure,
      expect.any(Function),
      expect.objectContaining({
        operation: "Couldn't remove Discord",
      })
    )
    expect(toast.error).not.toHaveBeenCalled()
  })
})
