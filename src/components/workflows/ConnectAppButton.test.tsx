/// <reference lib="dom" />
import { createSignal, flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const [pending, setPending] = createSignal(false)

const mocks = vi.hoisted(() => ({
  googleConnected: false,
  calls: [] as string[],
  updateGoogleSettings: vi.fn(),
  googleConnect: vi.fn(),
  refresh: vi.fn(),
  composioConnect: vi.fn(),
  release: vi.fn(),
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
  useConnectComposioApp: () => ({
    isPending: false,
    mutate: mocks.composioConnect,
  }),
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
  isComposioConnectionPending: (uid: string, id: string) =>
    uid === "u1" && id === "ca_linear" && pending(),
  releaseComposioAuthorization: mocks.release,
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
  setPending(false)
  mocks.composioConnect.mockReset()
  mocks.release.mockReset()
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
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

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

describe("ConnectAppButton for a Desktop Composio app", () => {
  const linear = {
    app: "Linear",
    tools: [],
    connect: { kind: "composio" as const, toolkit: "linear" },
  }
  const authorization = {
    redirectUrl: "https://connect.composio.dev/link/workflow?state=test#return",
    connectedAccountId: "ca_linear",
  }

  beforeEach(() => {
    vi.stubGlobal(
      "open",
      vi.fn(() => null)
    )
    mocks.composioConnect.mockImplementation(async () => {
      setPending(true)
      return authorization
    })
  })

  it("opens the full URL and refreshes readiness when its attempt settles", async () => {
    const handedOff = Promise.withResolvers<string>()
    const refreshed = Promise.withResolvers<void>()
    const openExternal = vi.fn(async (url: string) => {
      handedOff.resolve(url)
      return { ok: true }
    })
    mocks.refresh.mockImplementation(async () => refreshed.resolve())
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    render(() => <ConnectAppButton requirement={linear} />)

    fireEvent.click(screen.getByRole("button", { name: "Connect Linear" }))
    await expect(handedOff.promise).resolves.toBe(authorization.redirectUrl)
    await settle()
    expect(window.open).not.toHaveBeenCalled()
    expect(mocks.composioConnect).toHaveBeenCalledWith({ slug: "linear" })
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(mocks.release).not.toHaveBeenCalled()

    setPending(false)
    flush()

    await refreshed.promise
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })

  it("releases the attempt and re-enables the button after a rejected handoff", async () => {
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    const released = Promise.withResolvers<void>()
    mocks.release.mockImplementation(() => released.resolve())
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    render(() => <ConnectAppButton requirement={linear} />)
    const button = screen.getByRole("button", { name: "Connect Linear" })

    fireEvent.click(button)

    await released.promise
    flush()
    expect(mocks.release).toHaveBeenCalledWith("u1", "ca_linear")
    expect(button).not.toBeDisabled()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it("does not open a link that arrives after the workflow button is gone", async () => {
    const openExternal = vi.fn()
    const released = Promise.withResolvers<void>()
    mocks.release.mockImplementation(() => released.resolve())
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    const request = Promise.withResolvers<typeof authorization>()
    mocks.composioConnect.mockReturnValueOnce(request.promise)
    const { unmount } = render(() => <ConnectAppButton requirement={linear} />)
    fireEvent.click(screen.getByRole("button", { name: "Connect Linear" }))
    unmount()
    request.resolve(authorization)

    await released.promise
    expect(mocks.release).toHaveBeenCalledWith("u1", "ca_linear")
    expect(openExternal).not.toHaveBeenCalled()
  })
})
