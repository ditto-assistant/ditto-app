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
})
