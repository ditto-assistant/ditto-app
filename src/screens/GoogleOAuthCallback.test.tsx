import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearGoogleNativeOAuthPendingFlow,
  GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
  saveGoogleNativeOAuthPendingFlow,
} from "@/lib/googleOAuth"
import GoogleOAuthCallback from "./GoogleOAuthCallback"

const mocks = vi.hoisted(() => ({
  isNativePlatform: true,
  navigate: vi.fn(),
  exchangeGoogleCode: vi.fn(async () => {}),
  inAppBrowserClose: vi.fn(async () => {}),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.isNativePlatform,
  },
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    close: mocks.inAppBrowserClose,
  },
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/api/apps", () => ({
  exchangeGoogleCode: mocks.exchangeGoogleCode,
}))

describe("GoogleOAuthCallback", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.isNativePlatform = true
    mocks.navigate.mockClear()
    mocks.exchangeGoogleCode.mockClear()
    mocks.inAppBrowserClose.mockClear()
    clearGoogleNativeOAuthPendingFlow()
    window.history.pushState(
      {},
      "",
      "/google/callback?code=code-1&state=state-1"
    )
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    clearGoogleNativeOAuthPendingFlow()
    window.history.pushState({}, "", "/")
  })

  function renderCallback() {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <GoogleOAuthCallback />
      </QueryClientProvider>
    ))
  }

  it("finishes a pending native callback opened on the app route", async () => {
    saveGoogleNativeOAuthPendingFlow({
      userId: "user-1",
      redirectUri: GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
      createdAt: Date.now(),
    })

    renderCallback()

    await waitFor(() => {
      expect(mocks.exchangeGoogleCode).toHaveBeenCalledWith(
        "user-1",
        "code-1",
        GOOGLE_NATIVE_HTTPS_CALLBACK_URL,
        "state-1"
      )
    })
    await waitFor(() => {
      expect(mocks.inAppBrowserClose).toHaveBeenCalled()
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/?openModal=settings&openTab=apps",
        { replace: true }
      )
    })
  })

  it("offers ditto://oauth/callback return link on desktop web browsers without an opener", async () => {
    mocks.isNativePlatform = false
    const originalUA = navigator.userAgent
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36",
    })

    try {
      renderCallback()
      const link = document.querySelector<HTMLAnchorElement>(
        'a[href^="ditto://oauth/callback"]'
      )
      expect(link).not.toBeNull()
      const href = link!.getAttribute("href")!
      const parsed = new URL(href)
      expect(parsed.protocol).toBe("ditto:")
      expect(parsed.hostname).toBe("oauth")
      expect(parsed.pathname).toBe("/callback")
      expect(parsed.searchParams.get("callback_url")).toContain(
        "/google/callback?code=code-1&state=state-1"
      )
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: originalUA,
      })
    }
  })
})
