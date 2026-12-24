import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  googleConnected: false,
  calls: [] as string[],
  updateGoogleSettings: vi.fn(),
  googleConnect: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/api/apps", () => ({
  updateGoogleSettings: mocks.updateGoogleSettings,
}))
vi.mock("@/api/nativeApps", () => ({ nativeAppConnectAccess: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useConnectComposioApp: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/hooks/useNativeApps", () => ({
  useConnectNativeApp: () => ({
    busyApp: () => "",
    checkApp: () => "",
    connect: vi.fn(),
  }),
  useNativeApps: () => ({ isPending: false, data: undefined }),
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  markComposioAuthorizationReturned: vi.fn(),
  releaseComposioAuthorization: vi.fn(),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubOAuth: () => ({ connect: vi.fn(), isConnecting: () => false }),
}))
vi.mock("@/hooks/useSlack", () => ({
  useSlackOAuth: () => ({ connect: vi.fn(), isConnecting: () => false }),
}))
vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({
    connect: mocks.googleConnect,
    isConnecting: () => false,
  }),
}))
vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    isSuccess: true,
    get data() {
      return { isConnected: mocks.googleConnected }
    },
  }),
}))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useRefreshConnections: () => mocks.refresh,
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
}))

import { ConnectAppButton } from "./ConnectAppButton"

const gmail = {
  app: "Gmail",
  tools: [],
  connect: { kind: "google" as const, service: "gmail" },
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
  flush()
}

beforeEach(() => {
  mocks.googleConnected = false
  mocks.calls = []
  mocks.updateGoogleSettings.mockReset()
  mocks.updateGoogleSettings.mockImplementation(async (_uid, update) => {
    mocks.calls.push(`settings:${JSON.stringify(update)}`)
  })
  mocks.googleConnect.mockReset()
  mocks.googleConnect.mockImplementation(async () => {
    mocks.calls.push("consent")
  })
  mocks.refresh.mockReset()
  mocks.refresh.mockImplementation(async () => {
    mocks.calls.push("refresh")
  })
})
afterEach(cleanup)

describe("ConnectAppButton for a Google service", () => {
  it("asks Google for the permission when the account is already connected", async () => {
    mocks.googleConnected = true
    render(() => <ConnectAppButton requirement={gmail} />)
    fireEvent.click(screen.getByRole("button", { name: /Turn on Gmail/ }))
    await settle()
    // The service is on before consent, so Google's screen asks for it
    // (DITTO-1968: flipping the flag alone left a token without gmail.send).
    expect(mocks.calls.filter((c) => c !== "refresh")).toEqual([
      'settings:{"gmailEnabled":true}',
      "consent",
    ])
    // Readiness is re-read once the grant can have changed.
    expect(mocks.calls.lastIndexOf("refresh")).toBeGreaterThan(
      mocks.calls.indexOf("consent")
    )
  })

  it("connects the account first when none is connected", async () => {
    render(() => <ConnectAppButton requirement={gmail} />)
    fireEvent.click(screen.getByRole("button", { name: /Connect Gmail/ }))
    await settle()
    expect(mocks.calls.filter((c) => c !== "refresh")).toEqual(["consent"])
  })
})
