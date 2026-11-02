import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import {
  GITHUB_CALLBACK_READY_MESSAGE_TYPE,
  GITHUB_CALLBACK_TARGET_MESSAGE_TYPE,
  GITHUB_NATIVE_HTTPS_CALLBACK_URL,
} from "@/lib/githubOAuth"
import { useGitHubOAuth, useGitHubRepos } from "./useGitHub"

const mocks = vi.hoisted(() => {
  const state = {
    isNativePlatform: true,
    appUrlOpenListener: undefined as
      | ((event: { url: string }) => void)
      | undefined,
    browserClosedListener: undefined as (() => void) | undefined,
    browserNavigationListener: undefined as
      | ((event: { url?: string }) => void)
      | undefined,
    broadcastMessageListener: undefined as
      | ((event: MessageEvent) => void)
      | undefined,
    popupClosed: false,
  }
  const removeAppListener = vi.fn(async () => {})
  const removeBrowserClosedListener = vi.fn(async () => {})
  const removeBrowserNavigationListener = vi.fn(async () => {})
  const popupClose = vi.fn()
  const popupPostMessage = vi.fn()
  class GitHubReauthorizationRequiredError extends Error {}

  return {
    state,
    removeAppListener,
    removeBrowserClosedListener,
    removeBrowserNavigationListener,
    appAddListener: vi.fn(async (eventName: string, listener: unknown) => {
      if (eventName === "appUrlOpen") {
        state.appUrlOpenListener = listener as (event: { url: string }) => void
      }
      return { remove: removeAppListener }
    }),
    inAppBrowserAddListener: vi.fn(
      async (eventName: string, listener: unknown) => {
        if (eventName === "browserClosed") {
          state.browserClosedListener = listener as () => void
          return { remove: removeBrowserClosedListener }
        }
        if (eventName === "browserPageNavigationCompleted") {
          state.browserNavigationListener = listener as (event: {
            url?: string
          }) => void
          return { remove: removeBrowserNavigationListener }
        }
        return { remove: vi.fn(async () => {}) }
      }
    ),
    inAppBrowserOpenInWebView: vi.fn(async () => {}),
    inAppBrowserClose: vi.fn(async () => {}),
    getGitHubAuthURL: vi.fn(async () => ({
      url: "https://github.com/login/oauth/authorize",
      state: "state-1",
    })),
    exchangeGitHubCode: vi.fn(async () => ({
      id: "connection-1",
      githubLogin: "octocat",
      githubUserId: 1,
      avatarUrl: "",
      installationId: null,
      createdAt: "2026-07-02T00:00:00Z",
    })),
    getGitHubStatus: vi.fn(async () => ({
      connected: true,
      connection: {
        id: "connection-1",
        githubLogin: "octocat",
        githubUserId: 1,
        avatarUrl: "",
        installationId: null as number | null,
        createdAt: "2026-07-02T00:00:00Z",
      },
      dittoAccounts: [],
    })),
    GitHubReauthorizationRequiredError,
    listGitHubRepos: vi.fn(async () => []),
    disconnectGitHub: vi.fn(async () => {}),
    popupClose,
    popupPostMessage,
    popup: {
      close: popupClose,
      postMessage: popupPostMessage,
      get closed() {
        return state.popupClosed
      },
    } as unknown as Window,
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
  },
}))

class MockBroadcastChannel {
  constructor(_name: string) {}

  addEventListener(_eventName: string, listener: EventListener) {
    mocks.state.broadcastMessageListener = listener as (
      event: MessageEvent
    ) => void
  }

  removeEventListener(_eventName: string, listener: EventListener) {
    if (mocks.state.broadcastMessageListener === listener) {
      mocks.state.broadcastMessageListener = undefined
    }
  }

  close() {}
}

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: mocks.appAddListener,
  },
}))

vi.mock("@capacitor/inappbrowser", () => ({
  DefaultWebViewOptions: {
    showToolbar: true,
    showURL: true,
    clearCache: true,
    clearSessionCache: true,
    mediaPlaybackRequiresUserAction: false,
    closeButtonText: "Close",
    toolbarPosition: 0,
    showNavigationButtons: true,
    leftToRight: false,
    customWebViewUserAgent: null,
    android: {
      allowZoom: false,
      hardwareBack: true,
      pauseMedia: true,
      isIsolated: true,
    },
    iOS: {
      allowOverScroll: true,
      enableViewportScale: false,
      allowInLineMediaPlayback: false,
      surpressIncrementalRendering: false,
      viewStyle: 2,
      animationEffect: 2,
      allowsBackForwardNavigationGestures: true,
    },
  },
  InAppBrowser: {
    addListener: mocks.inAppBrowserAddListener,
    openInWebView: mocks.inAppBrowserOpenInWebView,
    close: mocks.inAppBrowserClose,
  },
  iOSViewStyle: {
    FULL_SCREEN: 2,
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/api/github", () => ({
  getGitHubAuthURL: mocks.getGitHubAuthURL,
  exchangeGitHubCode: mocks.exchangeGitHubCode,
  disconnectGitHub: mocks.disconnectGitHub,
  getGitHubStatus: mocks.getGitHubStatus,
  getDittoCodeInstallation: async () => null,
  GitHubReauthorizationRequiredError: mocks.GitHubReauthorizationRequiredError,
  listGitHubRepos: mocks.listGitHubRepos,
}))

describe("useGitHubOAuth", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.state.isNativePlatform = true
    mocks.state.appUrlOpenListener = undefined
    mocks.state.browserClosedListener = undefined
    mocks.state.browserNavigationListener = undefined
    mocks.state.broadcastMessageListener = undefined
    mocks.state.popupClosed = false
    mocks.removeAppListener.mockClear()
    mocks.removeBrowserClosedListener.mockClear()
    mocks.removeBrowserNavigationListener.mockClear()
    mocks.appAddListener.mockClear()
    mocks.inAppBrowserAddListener.mockClear()
    mocks.inAppBrowserOpenInWebView.mockClear()
    mocks.inAppBrowserClose.mockClear()
    mocks.getGitHubAuthURL.mockClear()
    mocks.exchangeGitHubCode.mockClear()
    mocks.getGitHubStatus.mockClear()
    mocks.listGitHubRepos.mockClear()
    mocks.disconnectGitHub.mockClear()
    mocks.popupClose.mockClear()
    mocks.popupPostMessage.mockClear()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    vi.spyOn(window, "open").mockReturnValue(mocks.popup)
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel)
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function renderOAuth() {
    let oauth!: ReturnType<typeof useGitHubOAuth>

    const Harness = () => {
      oauth = useGitHubOAuth()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => oauth
  }

  function renderRepos() {
    let repos!: ReturnType<typeof useGitHubRepos>

    const Harness = () => {
      repos = useGitHubRepos()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => repos
  }

  it("marks cached GitHub status for reconnection on a repo auth failure", async () => {
    mocks.listGitHubRepos.mockRejectedValueOnce(
      new mocks.GitHubReauthorizationRequiredError()
    )
    const repos = renderRepos()

    await waitFor(() => {
      expect(repos().isError).toBe(true)
    })
    expect(queryClient.getQueryData(["github-status", "user-1"])).toMatchObject(
      {
        connected: false,
        reauthorizationRequired: true,
        connection: { githubLogin: "octocat" },
      }
    )
    expect(mocks.listGitHubRepos).toHaveBeenCalledTimes(1)
  })

  it("opens native GitHub OAuth with the hosted redirect URI", async () => {
    const oauth = renderOAuth()

    await oauth().connect()

    expect(mocks.getGitHubAuthURL).toHaveBeenCalledWith(
      "user-1",
      GITHUB_NATIVE_HTTPS_CALLBACK_URL
    )
    expect(mocks.inAppBrowserOpenInWebView).toHaveBeenCalledWith({
      url: "https://github.com/login/oauth/authorize",
      options: expect.objectContaining({
        clearCache: false,
        clearSessionCache: false,
        closeButtonText: "Cancel",
        showNavigationButtons: false,
      }),
    })
    expect(oauth().isConnecting()).toBe(true)
  })

  it("exchanges the code when the native WebView reaches the hosted callback", async () => {
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.browserNavigationListener?.({
      url: `${GITHUB_NATIVE_HTTPS_CALLBACK_URL}?code=code-1&state=state-1`,
    })

    await waitFor(() => {
      expect(mocks.exchangeGitHubCode).toHaveBeenCalledWith(
        "user-1",
        "code-1",
        "state-1",
        GITHUB_NATIVE_HTTPS_CALLBACK_URL
      )
    })
    await waitFor(() => {
      expect(oauth().isConnecting()).toBe(false)
    })
    expect(mocks.inAppBrowserClose).toHaveBeenCalled()
    expect(mocks.removeAppListener).toHaveBeenCalled()
    expect(mocks.removeBrowserClosedListener).toHaveBeenCalled()
    expect(mocks.removeBrowserNavigationListener).toHaveBeenCalled()
  })

  it("exchanges the code when the native custom-scheme callback opens", async () => {
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.appUrlOpenListener?.({
      url: "ai.omniaura.ditto://github/callback?code=code-1&state=state-1",
    })

    await waitFor(() => {
      expect(mocks.exchangeGitHubCode).toHaveBeenCalledWith(
        "user-1",
        "code-1",
        "state-1",
        GITHUB_NATIVE_HTTPS_CALLBACK_URL
      )
    })
    await waitFor(() => {
      expect(oauth().isConnecting()).toBe(false)
    })
    expect(mocks.inAppBrowserClose).toHaveBeenCalled()
    expect(mocks.removeAppListener).toHaveBeenCalled()
    expect(mocks.removeBrowserClosedListener).toHaveBeenCalled()
    expect(mocks.removeBrowserNavigationListener).toHaveBeenCalled()
  })

  it("rejects native callbacks with a mismatched OAuth state", async () => {
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.appUrlOpenListener?.({
      url: "ai.omniaura.ditto://github/callback?code=code-1&state=wrong",
    })

    await waitFor(() => {
      expect(oauth().isConnecting()).toBe(false)
    })
    expect(mocks.exchangeGitHubCode).not.toHaveBeenCalled()
    expect(mocks.inAppBrowserClose).toHaveBeenCalled()
  })

  it("cleans up when the native browser is dismissed", async () => {
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.browserClosedListener?.()

    await waitFor(() => {
      expect(oauth().isConnecting()).toBe(false)
    })
    expect(mocks.exchangeGitHubCode).not.toHaveBeenCalled()
    expect(mocks.removeAppListener).toHaveBeenCalled()
    expect(mocks.removeBrowserClosedListener).toHaveBeenCalled()
    expect(mocks.removeBrowserNavigationListener).toHaveBeenCalled()
  })

  it("finishes web OAuth when the callback cannot access its opener", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.broadcastMessageListener?.(
      new MessageEvent("message", {
        data: {
          type: "github-oauth-callback",
          code: "code-1",
          state: "state-1",
          error: null,
          installationId: null,
          setupAction: null,
        },
      })
    )

    await waitFor(() => {
      expect(mocks.exchangeGitHubCode).toHaveBeenCalledWith(
        "user-1",
        "code-1",
        "state-1",
        GITHUB_NATIVE_HTTPS_CALLBACK_URL
      )
    })
    expect(toast.success).toHaveBeenCalledWith("GitHub connected!")
  })

  it("accepts the hosted callback message on a non-production web origin", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    await oauth().connect()
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://assistant.heyditto.ai",
        source: mocks.popup,
        data: { type: GITHUB_CALLBACK_READY_MESSAGE_TYPE },
      })
    )
    expect(mocks.popupPostMessage).toHaveBeenCalledWith(
      { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE },
      "https://assistant.heyditto.ai"
    )
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://assistant.heyditto.ai",
        source: mocks.popup,
        data: {
          type: "github-oauth-callback",
          code: "code-1",
          state: "state-1",
          error: null,
          installationId: null,
          setupAction: null,
        },
      })
    )

    await waitFor(() => {
      expect(mocks.exchangeGitHubCode).toHaveBeenCalledWith(
        "user-1",
        "code-1",
        "state-1",
        GITHUB_NATIVE_HTTPS_CALLBACK_URL
      )
    })
  })

  it("rejects callback messages from an untrusted origin", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    await oauth().connect()
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://attacker.example",
        source: mocks.popup,
        data: {
          type: "github-oauth-callback",
          code: "stolen-code",
          state: "state-1",
          error: null,
          installationId: null,
          setupAction: null,
        },
      })
    )

    expect(mocks.exchangeGitHubCode).not.toHaveBeenCalled()
    expect(oauth().isConnecting()).toBe(true)
  })

  it("reports a web OAuth failure when the callback cannot access its opener", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.broadcastMessageListener?.(
      new MessageEvent("message", {
        data: {
          type: "github-oauth-callback",
          code: null,
          state: "state-1",
          error: "access_denied",
          installationId: null,
          setupAction: null,
        },
      })
    )

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "GitHub sign-in failed: access_denied"
      )
    })
    expect(mocks.exchangeGitHubCode).not.toHaveBeenCalled()
  })

  it("reports when the web OAuth popup closes before returning a result", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    await oauth().connect()
    mocks.state.popupClosed = true

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("GitHub sign-in was canceled.")
    })
    expect(oauth().isConnecting()).toBe(false)
  })

  it("confirms a GitHub App installation from its callback", async () => {
    const oauth = renderOAuth()

    oauth().prepareAppInstallation()
    mocks.state.broadcastMessageListener?.(
      new MessageEvent("message", {
        data: {
          type: "github-oauth-callback",
          code: null,
          state: null,
          error: null,
          installationId: "123",
          setupAction: "install",
        },
      })
    )

    expect(toast.success).toHaveBeenCalledWith("GitHub App installed!")
    expect(mocks.getGitHubStatus).not.toHaveBeenCalled()
    expect(oauth().isInstalling()).toBe(false)
  })

  it("confirms a GitHub App installation when the user returns", async () => {
    mocks.state.isNativePlatform = false
    mocks.getGitHubStatus.mockResolvedValueOnce({
      connected: true,
      connection: {
        id: "connection-1",
        githubLogin: "octocat",
        githubUserId: 1,
        avatarUrl: "",
        installationId: 123,
        createdAt: "2026-07-02T00:00:00Z",
      },
      dittoAccounts: [],
    })
    const oauth = renderOAuth()

    oauth().prepareAppInstallation()
    mocks.state.popupClosed = true
    window.dispatchEvent(new Event("focus"))

    await waitFor(() => {
      expect(mocks.getGitHubStatus).toHaveBeenCalledWith("user-1")
    })
    expect(toast.success).toHaveBeenCalledWith("GitHub App installed!")
  })

  it("reports a canceled GitHub App installation when the user returns", async () => {
    mocks.state.isNativePlatform = false
    const oauth = renderOAuth()

    oauth().prepareAppInstallation()
    mocks.state.popupClosed = true
    window.dispatchEvent(new Event("focus"))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "GitHub App installation was not completed."
      )
    })
  })

  it("prevents duplicate disconnect requests while one is pending", async () => {
    let finishDisconnect!: () => void
    mocks.disconnectGitHub.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishDisconnect = resolve
        })
    )
    const oauth = renderOAuth()

    const firstDisconnect = oauth().disconnect()
    flush()
    expect(oauth().isDisconnecting()).toBe(true)
    await oauth().disconnect()
    expect(mocks.disconnectGitHub).toHaveBeenCalledTimes(1)

    finishDisconnect()
    await firstDisconnect
    expect(oauth().isDisconnecting()).toBe(false)
  })
})
