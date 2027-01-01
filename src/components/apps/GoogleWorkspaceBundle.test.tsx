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

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
// Tested on its own (OlderGoogleUses.test.tsx); it reads the API.
vi.mock("./OlderGoogleUses", () => ({ OlderGoogleUses: () => null }))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: vi.fn(),
  useConnectComposioApp: () => ({
    mutate: mocks.connectMutate,
  }),
}))
vi.mock("./OlderGoogleAgents", () => ({ OlderGoogleAgents: () => null }))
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

function expectWrappingAction(button: HTMLElement | null) {
  expect
    .soft(button)
    .toHaveClass(
      "h-auto",
      "min-h-11",
      "max-w-full",
      "whitespace-normal",
      "wrap-anywhere"
    )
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

  it("focuses individual services on disclosure and guards bulk selection against held Enter", async () => {
    const summary = summarizeGoogleWorkspace([
      {
        ...makeGoogleApp("googlesuper", "Google"),
        connectionStatus: "connected",
      },
      makeGoogleApp("gmail", "Gmail"),
    ])
    render(() => (
      <GoogleWorkspaceBundleDialog
        bundle={{
          summary: createMemo(() => summary),
          isPending: () => false,
          isError: () => false,
          refetch: vi.fn(),
          isConnected: vi.fn(async () => true),
        }}
        open={true}
        onOpenChange={vi.fn()}
        onReview={vi.fn()}
      />
    ))
    flush()
    const disclose = screen.getByRole("button", {
      name: "Connect a service on its own",
    })
    expectWrappingAction(disclose)
    disclose.focus()
    await fireEvent.click(disclose)
    flush()
    const heading = screen.getByRole("heading", { name: "Individual services" })
    expect.soft(heading).toHaveFocus()
    const bulk = screen.getByRole("button", { name: "Select all" })
    const held = { key: "Enter", repeat: true }
    expect.soft(await fireEvent.keyDown(bulk, held)).toBe(false)
    expect(await fireEvent.keyDown(bulk, { ...held, isComposing: true })).toBe(
      true
    )
    expect(await fireEvent.keyDown(bulk, { key: "Enter" })).toBe(true)
    expect(await fireEvent.keyDown(bulk, { key: " ", repeat: true })).toBe(true)
    expect(mocks.connectMutate).not.toHaveBeenCalled()
  })

  // DITTO-3697: the review must name the service and account, and must not
  // push the person to connect every other service.
  it("names the service and account that need review and preselects nothing", () => {
    const summary = summarizeGoogleWorkspace([
      {
        ...makeGoogleApp("gmail", "Gmail"),
        connectionStatus: "needs_attention",
        connections: [
          {
            id: "ca_1",
            status: "ACTIVE",
            alias: "home@example.com",
            identity: { email: "home@example.com", name: "" },
          },
          {
            id: "ca_2",
            status: "EXPIRED",
            alias: "work@example.com",
            identity: { email: "work@example.com", name: "" },
          },
        ],
      },
      makeGoogleApp("googlecalendar", "Google Calendar"),
      makeGoogleApp("googledrive", "Google Drive"),
    ])
    const onReview = vi.fn()
    render(() => (
      <GoogleWorkspaceBundleDialog
        bundle={{
          summary: createMemo(() => summary),
          isPending: () => false,
          isError: () => false,
          refetch: vi.fn(),
          isConnected: vi.fn(async () => false),
        }}
        open={true}
        onOpenChange={vi.fn()}
        onReview={onReview}
      />
    ))
    flush()
    expect(screen.getByRole("heading", { name: "Review Google" })).toBeTruthy()
    expect(screen.getByTestId("account-reach")).toBeTruthy()
    expect(screen.getByText("Gmail account 2: Sign-in expired.")).toBeTruthy()
    expect(screen.queryByText(/(home|work)@example.com/)).toBeNull()
    expect(screen.queryByRole("checkbox", { name: /Gmail/ })).toBeNull()
    expect(screen.getAllByRole("checkbox")).toHaveLength(2)
    for (const box of screen.getAllByRole("checkbox"))
      expect(box).not.toBeChecked()
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Review Gmail" }))
    expect(onReview).toHaveBeenCalledWith("gmail")
    expect(mocks.connectMutate).not.toHaveBeenCalled()
  })

  it("lets existing users keep individual access and reconsider without starting OAuth", () => {
    const summary = summarizeGoogleWorkspace([
      { ...makeGoogleApp("gmail", "Gmail"), connectionStatus: "connected" },
      makeGoogleApp("googlesuper", "Google"),
      makeGoogleApp("googlecalendar", "Google Calendar"),
    ])
    const bundle: GoogleWorkspaceBundle = {
      summary: createMemo(() => summary),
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
        onReview={vi.fn()}
      />
    ))
    flush()
    const upgrade = () =>
      screen.queryByRole("button", { name: "Connect all of Google" })
    expect(upgrade()).toBeTruthy()
    expectWrappingAction(upgrade())
    const keep = screen.getByRole("button", {
      name: "Keep individual services",
    })
    expectWrappingAction(keep)
    fireEvent.click(keep)
    flush()
    expect(upgrade()).toBeNull()
    expect(screen.getByText("Gmail")).toBeTruthy()
    const show = screen.getByRole("button", {
      name: "Show one sign-in for all of Google",
    })
    expectWrappingAction(show)
    fireEvent.click(show)
    flush()
    expect(upgrade()).toBeTruthy()
    expect(mocks.connectMutate).not.toHaveBeenCalled()
  })

  it.each(["googlesuper", "gmail"])(
    "requires a click and starts only the chosen %s consent",
    async (slug) => {
      const open = vi.spyOn(window, "open").mockReturnValue({
        closed: false,
        close: vi.fn(),
        location: { href: "about:blank" },
      } as unknown as Window)
      try {
        mocks.connectMutate.mockResolvedValueOnce({
          redirectUrl: "https://connect.composio.dev/" + slug,
          connectedAccountId: "ca-" + slug,
        })
        const summary = summarizeGoogleWorkspace([
          makeGoogleApp("gmail", "Gmail"),
          makeGoogleApp("googlesuper", "Google"),
        ])
        const bundle: GoogleWorkspaceBundle = {
          summary: createMemo(() => summary),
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
            onReview={vi.fn()}
          />
        ))
        flush()
        expect(open).not.toHaveBeenCalled()
        expect(mocks.connectMutate).not.toHaveBeenCalled()
        expect(summary.suggestedSlugs).toEqual([])
        if (slug === "gmail") {
          fireEvent.click(screen.getByRole("button", { name: /Select all/i }))
          flush()
        }
        fireEvent.click(
          screen.getByRole("button", {
            name:
              slug === "gmail"
                ? /Connect 1 service/i
                : /Connect all of Google/i,
          })
        )
        flush()
        await waitFor(() =>
          expect(mocks.connectMutate).toHaveBeenCalledTimes(1)
        )
        expect(mocks.connectMutate.mock.calls[0]?.[0].slug).toBe(slug)
      } finally {
        open.mockRestore()
      }
    }
  )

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
        onReview={vi.fn()}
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
        onReview={vi.fn()}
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
        onReview={vi.fn()}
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

  it("keeps a running bundle past the authorization hold while its consent popup is still open", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connectMutate.mockResolvedValueOnce({
      redirectUrl: "https://connect.composio.dev/gmail",
      connectedAccountId: "ca-gmail-live",
    })

    const apps = [makeGoogleApp("gmail", "Gmail")]
    const bundle: GoogleWorkspaceBundle = {
      summary: createMemo(() => summarizeGoogleWorkspace(apps)),
      isPending: () => false,
      isError: () => false,
      refetch: vi.fn(),
      isConnected: vi.fn(async () => false),
    }

    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow)
    try {
      render(() => (
        <GoogleWorkspaceBundleDialog
          bundle={bundle}
          open={true}
          onOpenChange={vi.fn()}
          onReview={vi.fn()}
        />
      ))
      flush()

      fireEvent.click(
        screen.getByRole("button", { name: /Connect 1 service/i })
      )
      flush()
      await waitFor(() => expect(mocks.connectMutate).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(screen.getByText(/Waiting for the Google window/i)).toBeTruthy()
      )

      // Advance past the authorization hold while the popup is still open.
      nowSpy.mockReturnValue(baseNow + 4 * 60_000)
      window.dispatchEvent(new Event("focus"))
      flush()

      expect(mocks.releaseAuthorizations).not.toHaveBeenCalled()
      expect(screen.getByText(/Waiting for the Google window/i)).toBeTruthy()

      // Once the popup closes, focusing the main window clears the stale run.
      popup.closed = true
      window.dispatchEvent(new Event("focus"))
      flush()

      expect(mocks.releaseAuthorizations).toHaveBeenCalledWith(
        "user-1",
        baseNow
      )
      expect(
        screen.getByRole("button", { name: /Connect 1 service/i })
      ).toBeEnabled()
    } finally {
      nowSpy.mockRestore()
      open.mockRestore()
    }
  })
})
