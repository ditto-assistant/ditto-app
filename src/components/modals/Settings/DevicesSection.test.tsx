/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import DevicesSection from "./DevicesSection"

const mocks = vi.hoisted(() => ({
  listHosts: vi.fn(),
  setActiveThreadId: vi.fn(),
}))

vi.mock("@/api/sessionControl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/sessionControl")>()
  return { ...actual, listHosts: () => mocks.listHosts() }
})

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    setActiveThreadId: mocks.setActiveThreadId,
    touchSession: vi.fn(),
  }),
}))

function renderSection(onOpenThread?: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <DevicesSection onOpenThread={onOpenThread} />
    </QueryClientProvider>
  ))
}

describe("DevicesSection", () => {
  beforeEach(() => {
    mocks.listHosts.mockReset()
    mocks.setActiveThreadId.mockReset()
  })

  it("lists devices with presence and opens a session's thread", async () => {
    mocks.listHosts.mockResolvedValue([
      {
        id: "mini",
        name: "Mac mini",
        kind: "desktop",
        platform: "darwin",
        online: false,
        lastSeenAt: "2026-04-29T21:10:00.000Z",
        sessions: [],
      },
      {
        id: "laptop",
        name: "MacBook Pro",
        kind: "cli",
        platform: "darwin",
        online: true,
        lastSeenAt: null,
        sessions: [
          {
            threadId: "external:inference-abc",
            harness: "claude-code",
            cwd: "~/code/app",
            mode: "tui",
            status: "idle",
          },
        ],
      },
    ])
    const onOpenThread = vi.fn()
    renderSection(onOpenThread)
    await waitFor(() => expect(screen.getByText("MacBook Pro")).toBeTruthy())
    // Online hosts sort first.
    const items = screen.getAllByTestId(/^device-/)
    expect(items[0].getAttribute("data-testid")).toBe("device-laptop")
    expect(screen.getByText("Mac mini")).toBeTruthy()
    expect(screen.getByText(/offline/)).toBeTruthy()

    fireEvent.click(screen.getByText("Claude Code"))
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(
      "external:inference-abc"
    )
    expect(onOpenThread).toHaveBeenCalled()
  })

  it("shows the empty state when no device is linked", async () => {
    mocks.listHosts.mockResolvedValue([])
    renderSection()
    await waitFor(() =>
      expect(screen.getByTestId("devices-empty")).toBeTruthy()
    )
  })
})
