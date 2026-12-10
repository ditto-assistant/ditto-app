import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Host } from "@/api/sessionControl"
import type { RemoteSessionRow } from "@/hooks/useRemoteSessionsDirectory"
import {
  CodeConnectedHostsStrip,
  CodeRemoteSessionsSection,
} from "./CodeRemotePanel"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  openThread: vi.fn(),
  registerThreadMetadata: vi.fn(),
  requestSettings: vi.fn(),
  kg: "",
  activeThreadId: null as string | null,
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => [],
    registerThreadMetadata: mocks.registerThreadMetadata,
    captureDirectoryTitleUpdate: () => vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: (...args: unknown[]) => mocks.requestSettings(...args),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

function sessionRow(
  overrides: Partial<RemoteSessionRow> = {}
): RemoteSessionRow {
  return {
    threadId: "thread-remote-1",
    sessionId: "launch-1",
    title: "Refactor auth middleware",
    kgID: "",
    harness: "claude-code",
    host: "MacBook Pro",
    online: true,
    metadata: {
      remoteControl: {
        sessionId: "launch-1",
        harness: "claude-code",
        inference: "router",
        transport: "cli",
      },
      inference: { session: "launch-1", harness: "claude-code" },
    },
    ...overrides,
  }
}

function hostEntry(overrides: Partial<Host> = {}): Host {
  return {
    id: "host-1",
    name: "MacBook Pro",
    kind: "cli",
    platform: "darwin",
    online: true,
    sessions: [],
    ...overrides,
  }
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

describe("CodeRemotePanel", () => {
  beforeEach(() => {
    mocks.fetch.mockReset()
    mocks.openThread.mockReset()
    mocks.registerThreadMetadata.mockReset()
    mocks.requestSettings.mockReset()
    mocks.kg = ""
    mocks.activeThreadId = null
  })

  it("lists online and offline remote sessions in the Code sidebar, collapses, and opens threads", async () => {
    const sessions = [
      sessionRow({
        threadId: "thread-offline",
        sessionId: "s-off",
        title: "Old Codex run",
        harness: "codex",
        host: "Linux Dev Box",
        online: false,
      }),
      sessionRow({
        threadId: "thread-online",
        sessionId: "s-on",
        title: "Live Claude session",
        harness: "claude-code",
        host: "MacBook Pro",
        online: true,
      }),
    ]
    mocks.fetch.mockImplementation((url: string) => {
      if (url.startsWith("/api/v5/sessions/active")) {
        return Promise.resolve({ sessions })
      }
      return Promise.resolve({ hosts: [] })
    })

    const onNavigate = vi.fn()
    const onStatusChange = vi.fn()
    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeRemoteSessionsSection
          onNavigate={onNavigate}
          onStatusChange={onStatusChange}
        />
      </QueryClientProvider>
    ))

    const section = await screen.findByTestId("code-remote-sessions-section")
    expect(section).toBeVisible()
    expect(onStatusChange).toHaveBeenLastCalledWith("has-sessions")

    // Online session appears first with live indicator.
    const buttons = screen.getAllByRole("button", {
      name: /Live Claude session|Old Codex run/,
    })
    expect(buttons[0]).toHaveAttribute("data-online", "true")
    expect(buttons[1]).toHaveAttribute("data-online", "false")

    // Clicking opens the remote session thread and notifies drawer navigation.
    await fireEvent.click(buttons[0]!)
    expect(mocks.registerThreadMetadata).toHaveBeenCalledOnce()
    expect(mocks.openThread).toHaveBeenCalledWith("thread-online")
    expect(onNavigate).toHaveBeenCalledOnce()

    // Header gear routes to Ditto Code on web and On this computer in Ditto Desktop.
    const manageButton = screen.getByRole("button", {
      name: "Manage connected devices",
    })
    await fireEvent.click(manageButton)
    expect(mocks.requestSettings).toHaveBeenLastCalledWith("ditto-code")
    window.dittoDesktop = { identity: {} } as unknown as Window["dittoDesktop"]
    try {
      await fireEvent.click(manageButton)
      expect(mocks.requestSettings).toHaveBeenLastCalledWith("local-computer")
    } finally {
      delete window.dittoDesktop
    }

    // Collapsing hides the list body via both hidden attribute and display: none.
    const toggle = screen.getByRole("button", { name: /Remote sessions/ })
    const listBody = document.getElementById("code-remote-sessions-list")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(listBody).toBeVisible()
    await fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(listBody).toHaveAttribute("hidden")
    expect(listBody).toHaveStyle({ display: "none" })
    expect(listBody).not.toBeVisible()
  })

  it("reports pending while the directory request is in flight, then empty when settled with no sessions", async () => {
    let resolveSessions!: (value: { sessions: RemoteSessionRow[] }) => void
    mocks.fetch.mockImplementation(
      () =>
        new Promise<{ sessions: RemoteSessionRow[] }>((resolve) => {
          resolveSessions = resolve
        })
    )

    const onStatusChange = vi.fn()
    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeRemoteSessionsSection onStatusChange={onStatusChange} />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(onStatusChange).toHaveBeenLastCalledWith("pending")
    )
    expect(screen.queryByTestId("code-remote-sessions-section")).toBeNull()

    resolveSessions({ sessions: [] })
    await waitFor(() =>
      expect(onStatusChange).toHaveBeenLastCalledWith("empty")
    )
    expect(screen.queryByTestId("code-remote-sessions-section")).toBeNull()
  })

  it("reports error with a retry action when the initial remote-sessions request fails", async () => {
    let attempt = 0
    mocks.fetch.mockImplementation(() => {
      attempt += 1
      if (attempt === 1) {
        return Promise.reject(new Error("network down"))
      }
      return Promise.resolve({
        sessions: [
          sessionRow({
            threadId: "thread-recovered",
            sessionId: "s-rec",
            title: "Recovered Claude session",
            online: true,
          }),
        ],
      })
    })

    const onStatusChange = vi.fn()
    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeRemoteSessionsSection onStatusChange={onStatusChange} />
      </QueryClientProvider>
    ))

    const errBanner = await screen.findByTestId("code-remote-sessions-error")
    expect(errBanner).toHaveTextContent(/Couldn't load remote sessions/)
    expect(onStatusChange).toHaveBeenLastCalledWith("error")

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    const section = await screen.findByTestId("code-remote-sessions-section")
    expect(section).toBeVisible()
    expect(onStatusChange).toHaveBeenLastCalledWith("has-sessions")
  })

  it("reports stale status with a visible retry hint when a refresh fails after loading cached sessions", async () => {
    let attempt = 0
    mocks.fetch.mockImplementation(() => {
      attempt += 1
      if (attempt === 2) {
        return Promise.reject(new Error("refresh timeout"))
      }
      return Promise.resolve({
        sessions: [
          sessionRow({
            threadId: "thread-cached",
            sessionId: "s-cached",
            title: "Cached Claude session",
            online: true,
          }),
        ],
      })
    })

    const onStatusChange = vi.fn()
    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeRemoteSessionsSection onStatusChange={onStatusChange} />
      </QueryClientProvider>
    ))

    await screen.findByTestId("code-remote-sessions-section")
    expect(onStatusChange).toHaveBeenLastCalledWith("has-sessions")
    expect(screen.queryByTestId("code-remote-sessions-stale")).toBeNull()

    // Trigger a refetch that fails while cached rows stay mounted.
    await client.refetchQueries({ queryKey: ["remoteSessionDirectory"] })

    const staleHint = await screen.findByTestId("code-remote-sessions-stale")
    expect(staleHint).toBeVisible()
    expect(staleHint).toHaveTextContent(/Refresh failed/)
    expect(onStatusChange).toHaveBeenLastCalledWith("stale")
    // Cached session row remains visible and usable.
    expect(
      screen.getByRole("button", { name: /Cached Claude session/ })
    ).toBeVisible()

    // Retrying recovers back to has-sessions and clears the stale hint.
    await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() =>
      expect(onStatusChange).toHaveBeenLastCalledWith("has-sessions")
    )
    expect(screen.queryByTestId("code-remote-sessions-stale")).toBeNull()
  })

  it("renders connected machines and quick-jump session cards on the Code start view", async () => {
    mocks.fetch.mockImplementation((url: string) => {
      if (url === "/api/v5/hosts") {
        return Promise.resolve({
          hosts: [
            hostEntry({
              id: "h-offline",
              name: "VPS Runner",
              platform: "linux",
              online: false,
            }),
            hostEntry({
              id: "h-online",
              name: "MacBook Pro",
              platform: "darwin",
              online: true,
            }),
          ],
        })
      }
      if (url.startsWith("/api/v5/sessions/active")) {
        return Promise.resolve({
          sessions: [
            sessionRow({
              threadId: "t-live",
              sessionId: "s-live",
              title: "Ship T3 remote control",
              host: "MacBook Pro",
              online: true,
            }),
          ],
        })
      }
      return Promise.resolve({})
    })

    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeConnectedHostsStrip />
      </QueryClientProvider>
    ))

    const strip = await screen.findByTestId("code-remote-strip")
    expect(strip).toHaveTextContent("1 of 2 machines online")
    expect(strip).toHaveTextContent("1 live")

    // Online host pill sorts before offline host pill.
    const hostItems = screen.getAllByRole("listitem")
    expect(hostItems[0]).toHaveAttribute("data-host-id", "h-online")
    expect(hostItems[0]).toHaveTextContent("macOS")
    expect(hostItems[1]).toHaveAttribute("data-host-id", "h-offline")
    expect(hostItems[1]).toHaveTextContent("Linux")

    // Quick-jump card opens the remote session.
    const card = screen.getByRole("button", { name: /Ship T3 remote control/ })
    await fireEvent.click(card)
    expect(mocks.openThread).toHaveBeenCalledWith("t-live")

    // Devices button opens Ditto Code settings on web, or On this computer in Ditto Desktop.
    await fireEvent.click(screen.getByRole("button", { name: "Devices" }))
    expect(mocks.requestSettings).toHaveBeenCalledWith("ditto-code")

    window.dittoDesktop = { identity: {} } as unknown as Window["dittoDesktop"]
    try {
      await fireEvent.click(screen.getByRole("button", { name: "Devices" }))
      expect(mocks.requestSettings).toHaveBeenLastCalledWith("local-computer")
    } finally {
      delete window.dittoDesktop
    }
  })

  it("stays hidden when there are no connected hosts or remote sessions", async () => {
    mocks.fetch.mockImplementation((url: string) => {
      if (url === "/api/v5/hosts") return Promise.resolve({ hosts: [] })
      return Promise.resolve({ sessions: [] })
    })

    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeConnectedHostsStrip />
      </QueryClientProvider>
    ))

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId("code-remote-strip")).toBeNull()
  })
})
