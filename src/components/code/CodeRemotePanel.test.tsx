import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Host } from "@/api/sessionControl"
import type { RemoteSessionRow } from "@/hooks/useRemoteSessionsDirectory"
import { CodeConnectedHostsStrip } from "./CodeRemotePanel"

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
    await waitFor(() =>
      expect(strip).toHaveTextContent("1 of 2 machines online")
    )
    await waitFor(() => expect(strip).toHaveTextContent("1 live"))

    // Online host pill sorts before offline host pill.
    const hostItems = screen.getAllByRole("listitem")
    expect(hostItems[0]).toHaveAttribute("data-host-id", "h-online")
    expect(hostItems[0]).toHaveTextContent("macOS")
    expect(hostItems[1]).toHaveAttribute("data-host-id", "h-offline")
    expect(hostItems[1]).toHaveTextContent("Linux")

    // Quick-jump card opens the remote session.
    const card = await screen.findByRole("button", {
      name: /Ship T3 remote control/,
    })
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

  it("says how to connect a computer when there are none", async () => {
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

    expect(await screen.findByText(/No computers connected yet/)).toBeVisible()
  })

  const strip = () => {
    const client = makeClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeConnectedHostsStrip />
      </QueryClientProvider>
    ))
    return client
  }

  it("waits for remote sessions before saying nothing is connected", async () => {
    let settle!: (value: { sessions: RemoteSessionRow[] }) => void
    mocks.fetch.mockImplementation((url: string) =>
      url === "/api/v5/hosts"
        ? Promise.resolve({ hosts: [] })
        : new Promise((resolve) => {
            settle = resolve
          })
    )
    const client = strip()
    await waitFor(() =>
      expect(
        client
          .getQueryCache()
          .getAll()
          .map((query) => query.state.status)
          .sort()
      ).toEqual(["pending", "success"])
    )
    flush()
    expect(screen.queryByText(/No computers connected yet/)).toBeNull()
    settle({ sessions: [] })
    expect(await screen.findByText(/No computers connected yet/)).toBeVisible()
  })

  it("offers a retry when computers cannot be loaded", async () => {
    let failing = true
    mocks.fetch.mockImplementation((url: string) => {
      if (url !== "/api/v5/hosts") return Promise.resolve({ sessions: [] })
      return failing
        ? Promise.reject(new Error("down"))
        : Promise.resolve({ hosts: [hostEntry()] })
    })
    strip()
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.queryByText(/No computers connected yet/)).toBeNull()
    failing = false
    await fireEvent.click(retry)
    expect(await screen.findByText("MacBook Pro")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("offers a retry when remote sessions cannot be loaded", async () => {
    let failing = true
    mocks.fetch.mockImplementation((url: string) => {
      if (url === "/api/v5/hosts") return Promise.resolve({ hosts: [] })
      return failing
        ? Promise.reject(new Error("down"))
        : Promise.resolve({ sessions: [sessionRow()] })
    })
    strip()
    expect(
      await screen.findByText("Couldn't load remote sessions.")
    ).toBeVisible()
    expect(screen.queryByText(/No computers connected yet/)).toBeNull()
    failing = false
    await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Refactor auth middleware")).toBeVisible()
    expect(screen.queryByText("Couldn't load remote sessions.")).toBeNull()
  })
})
