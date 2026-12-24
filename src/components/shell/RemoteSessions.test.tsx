import { fireEvent, render, screen } from "@solidjs/testing-library"
import { expect, it, vi } from "vitest"
import RemoteSessions from "./RemoteSessions"

import { createSignal, Show } from "solid-js"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  register: vi.fn(),
  kg: "",
  uid: "user-1" as string | undefined,
  sessions: [] as any[],
  existing: [] as any[],
  queryOptions: undefined as undefined | (() => any),
  fetch: vi.fn(),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => mocks.existing,
    registerThreadMetadata: mocks.register,
    captureDirectoryTitleUpdate: () => vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.open }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.uid ? { uid: mocks.uid } : undefined),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@tanstack/solid-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-query")>()
  const client = new actual.QueryClient()
  return {
    ...actual,
    useQueryClient: () => client,
    useQuery: (options: () => any) => {
      mocks.queryOptions = options
      return {
        dataUpdatedAt: 1,
        data: {
          sessions: mocks.sessions,
          scope: { uid: "user-1", kgID: mocks.kg, accountVersion: 0 },
        },
        isError: false,
        isSuccess: true,
        isRefetchError: false,
        refetch: vi.fn(),
      }
    },
  }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

it.each(["", "app_selected"])(
  "keeps the explicit directory graph scope for '%s'",
  async (kgID) => {
    mocks.kg = kgID
    mocks.uid = "user-1"
    mocks.fetch.mockReset().mockResolvedValue({ sessions: [] })
    render(() => <RemoteSessions />)
    const signal = new AbortController().signal
    await mocks.queryOptions!().queryFn({ signal })
    expect(mocks.fetch).toHaveBeenCalledWith(
      `/api/v5/sessions/active?${new URLSearchParams({ graphKgId: kgID })}`,
      expect.anything(),
      { user: { uid: "user-1" }, signal }
    )
    mocks.kg = ""
  }
)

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
  render(() => <RemoteSessions />)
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
  render(() => <RemoteSessions />)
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
  render(() => <RemoteSessions />)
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
  render(() => <RemoteSessions />)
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
      <RemoteSessions onThreadIds={reported} />
    </Show>
  ))
  expect(reported).toHaveBeenLastCalledWith(["router-thread"])
  setVisible(false)
  await Promise.resolve()
  expect(reported).toHaveBeenLastCalledWith([])
})

it("keeps a newer cached manual name visible and intact when opening a stale directory row", () => {
  mocks.sessions = [
    {
      threadId: "renamed",
      sessionId: "launch",
      title: "Stale native title",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "launch" } },
    },
  ]
  mocks.existing = [{ id: "renamed", title: "My manual name" }]
  render(() => <RemoteSessions />)
  expect(screen.queryByText("Stale native title")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /My manual name/ }))
  expect(mocks.register).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: "renamed",
      title: "My manual name",
    }),
    []
  )
  mocks.existing = []
})

it("hides a previously cached directory after sign-out", () => {
  mocks.sessions = [
    {
      threadId: "private-thread",
      sessionId: "private-launch",
      title: "Private task",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: {},
    },
  ]
  mocks.uid = undefined
  render(() => <RemoteSessions />)
  expect(screen.queryByRole("button", { name: /Private task/ })).toBeNull()
  mocks.uid = "user-1"
})

it("uses the directory title when the cached title is empty", () => {
  mocks.sessions = [
    {
      threadId: "untitled",
      sessionId: "launch",
      title: "Native directory name",
      kgID: "",
      harness: "claude-code",
      host: "Mac",
      online: true,
      metadata: { inference: { session: "launch" } },
    },
  ]
  mocks.existing = [{ id: "untitled", title: "" }]
  render(() => <RemoteSessions />)
  fireEvent.click(screen.getByRole("button", { name: /Native directory name/ }))
  expect(mocks.register).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "untitled", title: "Native directory name" }),
    []
  )
  mocks.existing = []
})
