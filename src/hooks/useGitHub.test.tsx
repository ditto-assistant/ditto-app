import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GITHUB_NATIVE_HTTPS_CALLBACK_URL } from "@/lib/githubOAuth"
import { useGitHubOAuth } from "./useGitHub"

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
  }
  const removeAppListener = vi.fn(async () => {})
  const removeBrowserClosedListener = vi.fn(async () => {})
  const removeBrowserNavigationListener = vi.fn(async () => {})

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
    disconnectGitHub: vi.fn(async () => {}),
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
  },
}))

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
  getGitHubStatus: vi.fn(),
  listGitHubRepos: vi.fn(),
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
    mocks.removeAppListener.mockClear()
    mocks.removeBrowserClosedListener.mockClear()
    mocks.removeBrowserNavigationListener.mockClear()
    mocks.appAddListener.mockClear()
    mocks.inAppBrowserAddListener.mockClear()
    mocks.inAppBrowserOpenInWebView.mockClear()
    mocks.inAppBrowserClose.mockClear()
    mocks.getGitHubAuthURL.mockClear()
    mocks.exchangeGitHubCode.mockClear()
    mocks.disconnectGitHub.mockClear()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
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
    expect(oauth().isDisconnecting()).toBe(true)
    await oauth().disconnect()
    expect(mocks.disconnectGitHub).toHaveBeenCalledTimes(1)

    finishDisconnect()
    await firstDisconnect
    expect(oauth().isDisconnecting()).toBe(false)
  })
})
