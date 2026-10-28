import { fireEvent, render, screen } from "@solidjs/testing-library"
import { expect, it, vi } from "vitest"
import V2RemoteSessions from "./V2RemoteSessions"

import { createSignal, Show } from "solid-js"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  register: vi.fn(),
  kg: "",
  sessions: [] as any[],
  existing: [] as any[],
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => mocks.existing,
    registerThreadMetadata: mocks.register,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.open }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    dataUpdatedAt: 1,
    data: { sessions: mocks.sessions },
    isError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

it("finds remote launches outside recents, distinguishes Router and MCP only, and isolates the selected graph", () => {
  mocks.sessions = [
    {
      threadId: "router-thread",
      sessionId: "launch-1",
      title: "Router task",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "launch-1" } },
    },
    {
      threadId: "native-thread",
      agentId: "native-agent",
      agent: {
        id: "native-agent",
        metadata: { mcpHarness: { id: "claude-code", evidence: "initialize" } },
      },
      threadKind: "mcp_session",
      sessionId: "launch-2",
      title: "Native task",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: {
        remoteControl: {
          sessionId: "launch-2",
          inference: "native",
          transport: "channels",
        },
      },
    },
    {
      threadId: "other-space",
      sessionId: "launch-3",
      title: "Team task",
      kgID: "team",
      harness: "codex",
      host: "Mac",
      online: false,
      metadata: { inference: { session: "launch-3" } },
    },
  ]
  render(() => <V2RemoteSessions />)
  expect(
    screen.getByRole("region", { name: "Claude Code remote sessions" })
  ).toBeTruthy()
  expect(screen.getByText(/MCP only · Channels/)).toBeTruthy()
  expect(screen.getByText(/Router · Online/)).toBeTruthy()
  expect(screen.queryByText("Team task")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /Native task/ }))
  expect(mocks.register).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "native-thread",
      agentId: "native-agent",
      threadKind: "mcp_session",
      metadata: expect.objectContaining({
        remoteControl: expect.objectContaining({ sessionId: "launch-2" }),
      }),
    }),
    [expect.objectContaining({ id: "native-agent" })]
  )
  expect(mocks.open).toHaveBeenCalledWith("native-thread")
})

it("preserves existing pin and graph fields when opening a remote row", () => {
  mocks.sessions = [
    {
      threadId: "router-thread",
      sessionId: "launch-1",
      title: "Router task",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "launch-1" } },
    },
  ]

  mocks.existing = [
    {
      id: "router-thread",
      pinned: true,
      kgID: "",
      createdAt: "2026-10-01T00:00:00Z",
    },
  ]
  render(() => <V2RemoteSessions />)
  fireEvent.click(screen.getByRole("button", { name: /Router task/ }))
  expect(mocks.register).toHaveBeenLastCalledWith(
    expect.objectContaining({ pinned: true, kgID: "" }),
    []
  )
  mocks.existing = []
})
it("keeps an unrecognized harness discoverable", () => {
  mocks.sessions = [
    {
      threadId: "future",
      sessionId: "future-launch",
      title: "Future task",
      kgID: "",
      harness: "new-client",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "future-launch" } },
    },
  ]
  render(() => <V2RemoteSessions />)
  expect(screen.getByRole("button", { name: /Future task/ })).toBeTruthy()
})

it("puts connected sessions first and preserves activity order within each presence group", () => {
  mocks.sessions = [
    ["offline-new", false],
    ["online-new", true],
    ["offline-old", false],
    ["online-old", true],
  ].map(([name, online]) => ({
    threadId: name,
    sessionId: name,
    title: name,
    kgID: "",
    harness: "claude-code",
    host: "Mac mini",
    online,
    metadata: { inference: { session: name } },
  }))
  render(() => <V2RemoteSessions />)
  expect(
    screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("data-remote-session-id"))
  ).toEqual(["online-new", "online-old", "offline-new", "offline-old"])
})

it("releases hidden-history IDs when its client panel unmounts", async () => {
  mocks.sessions = [
    {
      threadId: "router-thread",
      sessionId: "launch-1",
      title: "Router task",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "launch-1" } },
    },
  ]
  const [visible, setVisible] = createSignal(true)
  const reported = vi.fn()
  render(() => (
    <Show when={visible()}>
      <V2RemoteSessions onThreadIds={reported} />
    </Show>
  ))
  expect(reported).toHaveBeenLastCalledWith(["router-thread"])
  setVisible(false)
  await Promise.resolve()
  expect(reported).toHaveBeenLastCalledWith([])
})
