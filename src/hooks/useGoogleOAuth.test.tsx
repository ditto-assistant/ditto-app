import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"
import {
  clearGoogleNativeOAuthPendingFlow,
  GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
  GOOGLE_WORKSPACE_CONNECT_SCOPES,
} from "@/lib/googleOAuth"
import { toast } from "@/lib/toast"
import { useGoogleOAuth } from "./useGoogleOAuth"

const mocks = vi.hoisted(() => {
  const state = {
    isNativePlatform: true,
    platform: "ios",
  }

  return {
    state,
    signInWithNativeGoogleWorkspace: vi.fn(
      async (): Promise<string | null> => "server-code-1"
    ),
    getGoogleAuthURL: vi.fn(
      async () =>
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1"
    ),
    exchangeGoogleCode: vi.fn(async () => {}),
  }
})

vi.mock("@/lib/nativeGoogleWorkspaceAuth", () => ({
  signInWithNativeGoogleWorkspace: mocks.signInWithNativeGoogleWorkspace,
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
    getPlatform: () => mocks.state.platform,
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/api/apps", () => ({
  getGoogleAuthURL: mocks.getGoogleAuthURL,
  exchangeGoogleCode: mocks.exchangeGoogleCode,
}))

describe("useGoogleOAuth", () => {
  let queryClient: QueryClient
  let originalOpen: typeof window.open

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    originalOpen = window.open
    window.open = vi.fn(
      () => ({ closed: false, close: vi.fn() }) as unknown as Window
    )
    mocks.state.isNativePlatform = true
    mocks.state.platform = "ios"
    mocks.signInWithNativeGoogleWorkspace.mockReset()
    mocks.signInWithNativeGoogleWorkspace.mockResolvedValue("server-code-1")
    mocks.getGoogleAuthURL.mockClear()
    mocks.getGoogleAuthURL.mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1"
    )
    mocks.exchangeGoogleCode.mockClear()
    clearGoogleNativeOAuthPendingFlow()
  })

  afterEach(() => {
    vi.useRealTimers()
    window.open = originalOpen
    cleanup()
    queryClient.clear()
    clearGoogleNativeOAuthPendingFlow()
  })

  function renderOAuth(service?: "youtube" | "youtube-publish") {
    let oauth!: ReturnType<typeof useGoogleOAuth>

    const Harness = () => {
      oauth = useGoogleOAuth(service)
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => oauth
  }

  it("uses read-only YouTube scopes instead of Workspace defaults", async () => {
    const scopes = [
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ]
    mocks.getGoogleAuthURL.mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=youtube:state-1&scope=" +
        encodeURIComponent(scopes.join(" "))
    )
    const oauth = renderOAuth("youtube")
    await oauth().connect()
    expect(mocks.getGoogleAuthURL).toHaveBeenCalledWith(
      "user-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      "youtube"
    )
    expect(mocks.signInWithNativeGoogleWorkspace).toHaveBeenCalledWith(
      "client-1",
      scopes
    )
    expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
      "user-1",
      "server-code-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      "youtube:state-1"
    )
  })

  it("requests management only for YouTube publishing", async () => {
    const scopes = [
      "https://www.googleapis.com/auth/youtube.force-ssl",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ]
    mocks.getGoogleAuthURL.mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=youtube-publish:state-1&scope=" +
        encodeURIComponent(scopes.join(" "))
    )
    const oauth = renderOAuth("youtube-publish")
    await oauth().connect()
    expect(mocks.getGoogleAuthURL).toHaveBeenCalledWith(
      "user-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      "youtube-publish"
    )
    expect(mocks.signInWithNativeGoogleWorkspace).toHaveBeenCalledWith(
      "client-1",
      scopes
    )
    expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
      "user-1",
      "server-code-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      "youtube-publish:state-1"
    )
  })

  it("exchanges a native Google server auth code without opening a browser callback", async () => {
    const oauth = renderOAuth()

    await oauth().connect()

    expect(mocks.getGoogleAuthURL).toHaveBeenCalledWith(
      "user-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL
    )
    expect(mocks.signInWithNativeGoogleWorkspace).toHaveBeenCalledWith(
      "client-1",
      GOOGLE_WORKSPACE_CONNECT_SCOPES
    )
    expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
      "user-1",
      "server-code-1",
      GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      "state-1"
    )
    expect(oauth().isConnecting()).toBe(false)
  })

  it("does not open native Google sign-in when the backend auth URL is missing YouTube scopes", async () => {
    mocks.getGoogleAuthURL.mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?state=youtube:state-1&client_id=client-1&scope=%20"
    )
    const oauth = renderOAuth("youtube")

    await oauth().connect()

    expect(mocks.signInWithNativeGoogleWorkspace).not.toHaveBeenCalled()
    expect(mocks.exchangeGoogleCode).not.toHaveBeenCalled()
    expect(oauth().isConnecting()).toBe(false)
  })

  it("does not open native Google sign-in when the backend auth URL is missing a client id", async () => {
    mocks.getGoogleAuthURL.mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?state=state-1"
    )
    const oauth = renderOAuth()

    await oauth().connect()

    expect(mocks.signInWithNativeGoogleWorkspace).not.toHaveBeenCalled()
    expect(mocks.exchangeGoogleCode).not.toHaveBeenCalled()
    expect(oauth().isConnecting()).toBe(false)
  })

  it("clears the native connecting state when Google returns no server auth code", async () => {
    mocks.signInWithNativeGoogleWorkspace.mockResolvedValue(null)
    const oauth = renderOAuth()

    await oauth().connect()

    await waitFor(() => {
      expect(oauth().isConnecting()).toBe(false)
    })
    expect(mocks.exchangeGoogleCode).not.toHaveBeenCalled()
  })

  it("uses the desktop OAuth bridge and registered HTTPS callback on bundled ditto-desktop://app", async () => {
    mocks.state.isNativePlatform = false
    const originalLocation = window.location
    const authorize = vi.fn(async () => ({
      ok: true as const,
      callbackUrl: `${GOOGLE_NATIVE_HTTPS_CALLBACK_URL}?code=desktop-code-1&state=state-1`,
    }))
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const oauth = renderOAuth()
      await oauth().connect()

      expect(mocks.getGoogleAuthURL).toHaveBeenCalledWith(
        "user-1",
        GOOGLE_NATIVE_HTTPS_CALLBACK_URL
      )
      expect(authorize).toHaveBeenCalledWith({
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1",
        redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      })
      expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
        "user-1",
        "desktop-code-1",
        GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
        "state-1"
      )
      expect(oauth().isConnecting()).toBe(false)
    } finally {
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })

  it("fails visibly without opening a web popup when bundled ditto-desktop://app lacks the OAuth bridge", async () => {
    mocks.state.isNativePlatform = false
    const originalLocation = window.location
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    delete window.dittoDesktop

    try {
      const oauth = renderOAuth()
      await oauth().connect()

      expect(mocks.getGoogleAuthURL).not.toHaveBeenCalled()
      expect(window.open).not.toHaveBeenCalled()
      expect(mocks.exchangeGoogleCode).not.toHaveBeenCalled()
      expect(oauth().isConnecting()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("uses system-browser mode when desktop_system_browser_oauth is enabled and completes connection", async () => {
    mocks.state.isNativePlatform = false
    queryClient.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH]: true },
    })
    const originalLocation = window.location
    const authorize = vi.fn(async () => ({
      ok: true as const,
      callbackUrl: `${GOOGLE_NATIVE_HTTPS_CALLBACK_URL}?code=browser-code-1&state=state-1`,
    }))
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const oauth = renderOAuth()
      await oauth().connect()

      expect(authorize).toHaveBeenCalledWith({
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1",
        redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
        mode: "system-browser",
        fallbackToPopup: true,
      })
      expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
        "user-1",
        "browser-code-1",
        GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
        "state-1"
      )
    } finally {
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })

  it("rejects mismatched OAuth state without exchanging the authorization code", async () => {
    mocks.state.isNativePlatform = false
    queryClient.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH]: true },
    })
    const originalLocation = window.location
    const authorize = vi.fn(async () => ({
      ok: true as const,
      callbackUrl: `${GOOGLE_NATIVE_HTTPS_CALLBACK_URL}?code=stolen-code&state=wrong-state`,
    }))
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const oauth = renderOAuth()
      await oauth().connect()

      expect(mocks.exchangeGoogleCode).not.toHaveBeenCalled()
      expect(oauth().isConnecting()).toBe(false)
    } finally {
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })

  it("offers an in-app popup fallback action when system-browser redirect times out", async () => {
    mocks.state.isNativePlatform = false
    queryClient.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH]: true },
    })
    const toastError = vi.spyOn(toast, "error")
    const originalLocation = window.location
    const authorize = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, code: "timeout" as const })
      .mockResolvedValueOnce({
        ok: true as const,
        callbackUrl: `${GOOGLE_NATIVE_HTTPS_CALLBACK_URL}?code=popup-fallback-code&state=state-1`,
      })
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const oauth = renderOAuth()
      await oauth().connect()

      expect(authorize).toHaveBeenNthCalledWith(1, {
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1",
        redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
        mode: "system-browser",
        fallbackToPopup: true,
      })
      const toastOptions = toastError.mock.calls[0]?.[1] as
        | { action?: { label: string; onClick: () => void } }
        | undefined
      expect(toastOptions?.action?.label).toBe("Use in-app window")

      toastOptions!.action!.onClick()
      await waitFor(() => {
        expect(authorize).toHaveBeenCalledTimes(2)
      })
      expect(authorize).toHaveBeenNthCalledWith(2, {
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?client_id=client-1&state=state-1",
        redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      })
      await waitFor(() => {
        expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
          "user-1",
          "popup-fallback-code",
          GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
          "state-1"
        )
      })
    } finally {
      toastError.mockRestore()
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })
})
