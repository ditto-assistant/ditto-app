/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createMemo, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioApp } from "@/api/composio"
import {
  clearComposioBundleRun,
  writeComposioBundleRun,
} from "@/lib/composioConnectFlow"
import {
  type GoogleWorkspaceBundle,
  GoogleWorkspaceBundleDialog,
} from "./GoogleWorkspaceBundle"
import { summarizeGoogleWorkspace } from "./googleWorkspace"

const mocks = vi.hoisted(() => ({
  connectMutate: vi.fn(),
  releaseAuthorizations: vi.fn(),
}))

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: vi.fn(),
  useConnectComposioApp: () => ({
    mutate: mocks.connectMutate,
  }),
}))

vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  COMPOSIO_AUTHORIZATION_HOLD_MS: 3 * 60_000,
  releaseComposioAppAuthorizations: mocks.releaseAuthorizations,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

function makeGoogleApp(slug: string, name: string): ComposioApp {
  return {
    slug,
    name,
    description: `${name} integration`,
    categories: ["productivity"],
    toolCount: 1,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "",
    source: "composio",
    connectionStatus: "available",
    connections: [],
    maxConnections: 10,
  }
}

describe("GoogleWorkspaceBundleDialog on bundled ditto-desktop://app", () => {
  const originalLocation = window.location
  const originalDesktop = window.dittoDesktop

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    clearComposioBundleRun()
  })

  afterEach(() => {
    cleanup()
    clearComposioBundleRun()
    localStorage.clear()
    vi.unstubAllGlobals()
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: originalDesktop,
    })
  })

  it("advances through each Google service via the desktop OAuth bridge after backend confirmation", async () => {
    const steps: Array<
      ReturnType<
        typeof Promise.withResolvers<
          | { ok: true; callbackUrl: string }
          | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }
        >
      >
    > = []
    const authorize = vi.fn(() => {
      const deferred = Promise.withResolvers<
        | { ok: true; callbackUrl: string }
        | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }
      >()
      steps.push(deferred)
      return deferred.promise
    })
    const cancel = vi.fn(async () => ({ ok: true }))

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        oauth: { authorize, cancel },
        clearAuthSession: vi.fn(),
        openExternal: vi.fn(),
        persistWindowStateForSmoke: vi.fn(),
        onCommand: vi.fn(() => () => {}),
      },
    })

    mocks.connectMutate.mockImplementation(
      async ({ slug }: { slug: string }) => ({
        redirectUrl: `https://connect.composio.dev/${slug}`,
        connectedAccountId: `ca-${slug}`,
      })
    )

    const apps = [
      makeGoogleApp("gmail", "Gmail"),
      makeGoogleApp("googlecalendar", "Google Calendar"),
    ]
    const isConnected = vi.fn(async () => true)
    const refetch = vi.fn()
    const onConnected = vi.fn()
    const onOpenChange = vi.fn()
    const bundle: GoogleWorkspaceBundle = {
      summary: createMemo(() => summarizeGoogleWorkspace(apps)),
      isPending: () => false,
      isError: () => false,
      refetch,
      isConnected,
    }

    render(() => (
      <GoogleWorkspaceBundleDialog
        bundle={bundle}
        open={true}
        onOpenChange={onOpenChange}
        onConnected={onConnected}
      />
    ))
    flush()

    fireEvent.click(
      screen.getByRole("button", { name: /Connect (\d+|\{n\}) services/i })
    )

    await waitFor(() => expect(authorize).toHaveBeenCalledTimes(1))
    expect(authorize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        authorizationUrl: "https://connect.composio.dev/gmail",
        redirectUri: "https://app.heyditto.ai/settings/apps",
      })
    )

    // Step 1 finishes: main process intercepts hosted Composio callback and returns.
    steps[0]!.resolve({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/settings/apps?composio_connection=complete",
    })

    await waitFor(() => expect(authorize).toHaveBeenCalledTimes(2))
    expect(isConnected).toHaveBeenCalledWith("gmail")
    expect(authorize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        authorizationUrl: "https://connect.composio.dev/googlecalendar",
        redirectUri: "https://app.heyditto.ai/settings/apps",
      })
    )

    // Step 2 finishes: bundle completes and notifies caller.
    steps[1]!.resolve({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/settings/apps?composio_connection=complete",
    })

    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1))
    expect(isConnected).toHaveBeenCalledWith("googlecalendar")
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(refetch).toHaveBeenCalled()
  })

  it("stops the bundle without minting step 2 when step 1 is dismissed without connecting", async () => {
    const step1 = Promise.withResolvers<
      | { ok: true; callbackUrl: string }
      | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }
    >()
    const authorize = vi.fn(() => step1.promise)

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
        clearAuthSession: vi.fn(),
        openExternal: vi.fn(),
        persistWindowStateForSmoke: vi.fn(),
        onCommand: vi.fn(() => () => {}),
      },
    })

    mocks.connectMutate.mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/gmail",
      connectedAccountId: "ca-gmail",
    })

    const apps = [
      makeGoogleApp("gmail", "Gmail"),
      makeGoogleApp("googlecalendar", "Google Calendar"),
    ]
    const isConnected = vi.fn(async () => false)
    const onConnected = vi.fn()
    const onOpenChange = vi.fn()
    const bundle: GoogleWorkspaceBundle = {
      summary: createMemo(() => summarizeGoogleWorkspace(apps)),
      isPending: () => false,
      isError: () => false,
      refetch: vi.fn(),
      isConnected,
    }

    render(() => (
      <GoogleWorkspaceBundleDialog
        bundle={bundle}
        open={true}
        onOpenChange={onOpenChange}
        onConnected={onConnected}
      />
    ))
    flush()

    fireEvent.click(
      screen.getByRole("button", { name: /Connect (\d+|\{n\}) services/i })
    )
    await waitFor(() => expect(authorize).toHaveBeenCalledTimes(1))

    step1.resolve({ ok: false, code: "cancelled" })

    await waitFor(() => expect(isConnected).toHaveBeenCalledWith("gmail"))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Connect (\d+|\{n\}) services/i })
      ).toBeTruthy()
    )
    expect(authorize).toHaveBeenCalledTimes(1)
    expect(mocks.connectMutate).toHaveBeenCalledTimes(1)
    expect(onConnected).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("clears an abandoned running bundle when reopening the dialog past the authorization hold window (DITTO-2064)", () => {
    const staleStartedAt = Date.now() - 4 * 60_000
    writeComposioBundleRun(
      {
        slugs: ["gmail"],
        index: 0,
        connected: [],
        failed: [],
        unconfirmed: [],
        status: "running",
        startedAt: staleStartedAt,
        updatedAt: staleStartedAt,
      },
      staleStartedAt
    )

    const apps = [makeGoogleApp("gmail", "Gmail")]
    const bundle: GoogleWorkspaceBundle = {
      summary: createMemo(() => summarizeGoogleWorkspace(apps)),
      isPending: () => false,
      isError: () => false,
      refetch: vi.fn(),
      isConnected: vi.fn(async () => false),
    }

    render(() => (
      <GoogleWorkspaceBundleDialog
        bundle={bundle}
        open={true}
        onOpenChange={vi.fn()}
      />
    ))
    flush()

    expect(mocks.releaseAuthorizations).toHaveBeenCalledWith(
      "user-1",
      staleStartedAt
    )
    expect(
      screen.getByRole("button", { name: /Connect 1 service/i })
    ).toBeEnabled()
    expect(screen.queryByText(/Waiting for the Google window/i)).toBeNull()
  })
})
