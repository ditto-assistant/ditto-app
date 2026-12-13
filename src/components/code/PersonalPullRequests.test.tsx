import { queueIdentity, readQueue } from "./prQueue"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { PersonalPullRequests } from "./PersonalPullRequests"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  conversations: vi.fn(),
  open: vi.fn(),
  navigate: vi.fn(),
  updateThread: vi.fn(),
  connectGitHub: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  rememberPersonalPRThread: vi.fn(),
  DeletedError: class extends Error {},
  uid: (): string => "alice",
  version: (): number => 1,
  statusVersion: (): number => mocks.version(),
  graphStatus: (): string => "main",
  connected: (): boolean => true,
  reauthorizationRequired: (): boolean => false,
  connection: () => ({ id: "alice-connection", githubUserId: 11 }),
}))
vi.mock("@/api/github", () => ({
  listPersonalPullRequests: mocks.list,
  listPersonalPRConversations: mocks.conversations,
  openPersonalPullRequest: mocks.open,
  GitHubPRConversationDeletedError: mocks.DeletedError,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: mocks.uid() }),
    accountScopedStateVersion: () => mocks.version(),
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ status: mocks.graphStatus() }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: (...args: unknown[]) =>
    mocks.setActiveGraphAlias(...args),
}))
vi.mock("@/lib/codeThreads", () => ({
  rememberPersonalPRThread: (...args: unknown[]) =>
    mocks.rememberPersonalPRThread(...args),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.navigate }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ updateThread: mocks.updateThread }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    status: "success",
    fetchStatus: "idle",
    isPlaceholderData: false,
    get dataUpdatedAt() {
      return mocks.statusVersion()
    },
    get data() {
      return {
        connected: mocks.connected(),
        reauthorizationRequired: mocks.reauthorizationRequired(),
        connection: mocks.connected() ? mocks.connection() : null,
      }
    },
  }),
  useGitHubOAuth: () => ({
    connect: mocks.connectGitHub,
    isConnecting: () => false,
  }),
}))

const pr = {
  id: 1,
  number: 3,
  title: "Alice's private change",
  repository: "acme/demo",
  url: "https://github.com/acme/demo/pull/3",
  updatedAt: "2026-11-01T00:00:00Z",
}
const page = (
  items: (typeof pr & { state?: "open" | "closed" | "merged" })[]
) => ({
  items,
  totalCount: items.length,
  incomplete: false,
  hasMore: false,
})

it("rechecks a settled conversation before opening it", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockResolvedValue(page([]))
  mocks.conversations.mockResolvedValue(page([{ ...pr, state: "closed" }]))
  mocks.open.mockResolvedValue({
    threadId: "saved-thread",
    actor: { id: 11, login: "alice" },
  })
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(screen.getByRole("button", { name: "Conversations" }))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  expect(mocks.open).toHaveBeenCalledWith(
    "alice",
    expect.objectContaining({ repository: "acme/demo", number: 3 }),
    false
  )
  await waitFor(() =>
    expect(mocks.navigate).toHaveBeenCalledWith("saved-thread")
  )
})

it("starts a new conversation only after an explicit choice", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockReset().mockResolvedValue(page([pr]))
  mocks.open
    .mockReset()
    .mockRejectedValueOnce(new mocks.DeletedError())
    .mockResolvedValueOnce({
      threadId: "new-thread",
      actor: { id: 11, login: "alice" },
    })
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  const start = await screen.findByRole("button", {
    name: "Start a new conversation",
  })
  expect(screen.getByText(/won't restore deleted history/)).toBeInTheDocument()
  expect(mocks.open).toHaveBeenCalledTimes(1)
  expect(mocks.navigate).not.toHaveBeenCalled()
  await fireEvent.click(start)
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("new-thread"))
  expect(mocks.open).toHaveBeenLastCalledWith("alice", pr, true)
})

it("does not open a previous account's conversation after an account switch", async () => {
  const [uid, setUID] = createSignal("alice")
  const [version, setVersion] = createSignal(1)
  mocks.uid = uid
  mocks.version = version
  mocks.connection = () =>
    uid() === "alice"
      ? { id: "alice-connection", githubUserId: 11 }
      : { id: "bob-connection", githubUserId: 22 }
  mocks.list.mockImplementation(async (user: string) =>
    page(user === "alice" ? [pr] : [])
  )
  let finish!: (value: unknown) => void
  mocks.open.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  setUID("bob")
  setVersion(2)
  finish({ threadId: "alice-thread", actor: { id: 11, login: "alice" } })
  await waitFor(() =>
    expect(screen.queryByText("Alice's private change")).toBeNull()
  )
  await waitFor(() =>
    expect(mocks.list).toHaveBeenCalledWith("bob", "review-requested", 1)
  )
  expect(mocks.navigate).not.toHaveBeenCalled()
})

it("does not navigate when the person switches lists while opening", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list
    .mockReset()
    .mockImplementation(async (_uid: string, kind: string) =>
      page(kind === "review-requested" ? [pr] : [])
    )
  let finish!: (value: unknown) => void
  mocks.open.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  await fireEvent.click(
    screen.getByRole("button", { name: "Your pull requests" })
  )
  finish({ threadId: "old-thread", actor: { id: 11, login: "alice" } })
  await waitFor(() =>
    expect(screen.queryByText("Alice's private change")).toBeNull()
  )
  expect(mocks.navigate).not.toHaveBeenCalled()
})

it("clears a deleted-conversation notice when changing pages", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.statusVersion = () => mocks.version()
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list
    .mockReset()
    .mockImplementation(async (_uid: string, _kind: string, n: number) =>
      n === 1
        ? { ...page([pr]), hasMore: true }
        : page([{ ...pr, id: 2, number: 4, title: "Second page" }])
    )
  mocks.open.mockReset().mockRejectedValue(new mocks.DeletedError())
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  await screen.findByRole("button", { name: "Start a new conversation" })
  await fireEvent.click(screen.getByRole("button", { name: "Next" }))
  await screen.findByRole("button", { name: /Second page/ })
  expect(
    screen.queryByRole("button", { name: "Start a new conversation" })
  ).toBeNull()
  expect(mocks.open).toHaveBeenCalledTimes(1)
})

it("returns to page one when the account identity changes", async () => {
  const [uid, setUID] = createSignal("alice")
  const [version, setVersion] = createSignal(1)
  mocks.uid = uid
  mocks.version = version
  mocks.statusVersion = () => mocks.version()
  mocks.connection = () =>
    uid() === "alice"
      ? { id: "alice-connection", githubUserId: 11 }
      : { id: "bob-connection", githubUserId: 22 }
  mocks.list
    .mockReset()
    .mockImplementation(async (user: string, _kind: string, n: number) =>
      user === "alice" && n === 1
        ? { ...page([pr]), hasMore: true }
        : user === "bob" && n === 1
          ? page([{ ...pr, title: "Bob's change" }])
          : page([])
    )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await screen.findByRole("button", { name: /Alice's private change/ })
  await fireEvent.click(screen.getByRole("button", { name: "Next" }))
  await waitFor(() =>
    expect(mocks.list).toHaveBeenCalledWith("alice", "review-requested", 2)
  )
  setUID("bob")
  setVersion(2)
  await screen.findByRole("button", { name: /Bob's change/ })
  expect(mocks.list).toHaveBeenCalledWith("bob", "review-requested", 1)
})

it("ignores an open failure after the GitHub connection changes", async () => {
  const [conn, setConn] = createSignal({
    id: "alice-connection",
    githubUserId: 11,
  })
  const [statusVersion, setStatusVersion] = createSignal(1)
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.statusVersion = statusVersion
  mocks.connection = conn
  mocks.list.mockReset().mockResolvedValue(page([pr]))
  let fail!: (reason: Error) => void
  mocks.open.mockReset().mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  setConn({ id: "new-connection", githubUserId: 22 })
  setStatusVersion(2)
  await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThan(1))
  fail(new Error("old connection failed"))
  await waitFor(() =>
    expect(screen.queryByText("Opening conversation…")).toBeNull()
  )
  expect(screen.queryByText(/Couldn't open this pull request/)).toBeNull()
  mocks.statusVersion = () => mocks.version()
})

it("returns to page one after reconnecting a different GitHub account", async () => {
  const [conn, setConn] = createSignal({
    id: "alice-connection",
    githubUserId: 11,
  })
  const [statusVersion, setStatusVersion] = createSignal(1)
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.statusVersion = statusVersion
  mocks.connection = conn
  mocks.list
    .mockReset()
    .mockImplementation(async (_uid: string, _kind: string, n: number) =>
      n === 1 ? { ...page([pr]), hasMore: true } : page([])
    )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await screen.findByRole("button", { name: /Alice's private change/ })
  await fireEvent.click(screen.getByRole("button", { name: "Next" }))
  await waitFor(() =>
    expect(mocks.list).toHaveBeenCalledWith("alice", "review-requested", 2)
  )
  setConn({ id: "new-connection", githubUserId: 22 })
  setStatusVersion(2)
  await screen.findByRole("button", { name: /Alice's private change/ })
  expect(
    mocks.list.mock.calls.filter((args) => args[2] === 1).length
  ).toBeGreaterThan(1)
  mocks.statusVersion = () => mocks.version()
})

it("keeps the page when GitHub status refreshes for the same connection", async () => {
  const [statusVersion, setStatusVersion] = createSignal(1)
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.statusVersion = statusVersion
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list
    .mockReset()
    .mockImplementation(async (_uid: string, _kind: string, n: number) =>
      n === 1
        ? { ...page([pr]), hasMore: true }
        : page([{ ...pr, id: 2, title: "Second page" }])
    )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await screen.findByRole("button", { name: /Alice's private change/ })
  await fireEvent.click(screen.getByRole("button", { name: "Next" }))
  await screen.findByRole("button", { name: /Second page/ })
  setStatusVersion(2)
  flush()
  await Promise.resolve()
  expect(
    screen.getByRole("button", { name: /Second page/ })
  ).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Previous" })).not.toBeDisabled()
  mocks.statusVersion = () => mocks.version()
})

it("clears the deleted prompt when startNew succeeds after leaving Personal Space", async () => {
  const [graphStatus, setGraphStatus] = createSignal("main")
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.statusVersion = () => 1
  mocks.graphStatus = graphStatus
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockReset().mockResolvedValue(page([pr]))
  let finishStartNew!: (value: unknown) => void
  mocks.open
    .mockReset()
    .mockRejectedValueOnce(new mocks.DeletedError())
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStartNew = resolve
        })
    )
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Alice's private change/ })
  )
  const start = await screen.findByRole("button", {
    name: "Start a new conversation",
  })
  await fireEvent.click(start)
  setGraphStatus("team")
  finishStartNew({
    threadId: "created-while-away",
    actor: { id: 11, login: "alice" },
  })
  await Promise.resolve()
  await Promise.resolve()
  setGraphStatus("main")
  await screen.findByRole("button", { name: /Alice's private change/ })
  expect(
    screen.queryByRole("button", { name: "Start a new conversation" })
  ).toBeNull()
  expect(mocks.navigate).not.toHaveBeenCalled()
  mocks.graphStatus = () => "main"
})

it("archives and restores a PR conversation from Code", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockResolvedValue(page([]))
  const conversation = { ...pr, id: "saved-thread", state: "closed" as const }
  mocks.conversations.mockResolvedValue({
    items: [conversation],
    incomplete: false,
    hasMore: false,
  })
  mocks.updateThread.mockReset().mockResolvedValue(undefined)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(screen.getByRole("button", { name: "Conversations" }))
  await fireEvent.click(
    await screen.findByRole("button", {
      name: "Archive Alice's private change",
    })
  )
  await waitFor(() =>
    expect(mocks.updateThread).toHaveBeenCalledWith("saved-thread", {
      status: "archived",
      pinned: false,
    })
  )
  await fireEvent.click(screen.getByRole("button", { name: "Archived" }))
  await fireEvent.click(
    await screen.findByRole("button", {
      name: "Restore Alice's private change",
    })
  )
  await waitFor(() =>
    expect(mocks.updateThread).toHaveBeenCalledWith("saved-thread", {
      status: "active",
    })
  )
})

it("groups settled conversations under Settled and filters PRs by search", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connected = () => true
  mocks.reauthorizationRequired = () => false
  mocks.graphStatus = () => "main"
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockResolvedValue(page([]))
  mocks.conversations.mockResolvedValue({
    items: [
      {
        ...pr,
        id: "open-thread",
        number: 10,
        title: "Open feature PR",
        state: "open" as const,
      },
      {
        ...pr,
        id: "merged-thread",
        number: 11,
        title: "Merged bugfix PR",
        state: "merged" as const,
      },
    ],
    incomplete: false,
    hasMore: false,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(screen.getByRole("button", { name: "Conversations" }))
  await screen.findByRole("button", { name: /^Open feature PR/ })
  expect(screen.getByRole("heading", { name: "Settled" })).toBeInTheDocument()
  const search = screen.getByRole("searchbox", { name: "Filter pull requests" })
  await fireEvent.input(search, { target: { value: "bugfix" } })
  expect(screen.queryByRole("button", { name: /^Open feature PR/ })).toBeNull()
  expect(
    screen.getByRole("button", { name: /^Merged bugfix PR/ })
  ).toBeInTheDocument()
})

it("offers one-click Switch to Personal Space and Connect GitHub actions", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.graphStatus = () => "team"
  mocks.setActiveGraphAlias.mockReset()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const { unmount } = render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    screen.getByRole("button", { name: "Switch to Personal Space" })
  )
  expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
  unmount()

  mocks.graphStatus = () => "main"
  mocks.connected = () => false
  mocks.connectGitHub.mockReset()
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(screen.getByRole("button", { name: "Connect GitHub" }))
  expect(mocks.connectGitHub).toHaveBeenCalledTimes(1)
  mocks.connected = () => true
})

it("restores the human filter, query and scroll when returning from a review", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.graphStatus = () => "main"
  mocks.connected = () => true
  mocks.reauthorizationRequired = () => false
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockReset().mockResolvedValue(
    page([
      pr,
      {
        ...pr,
        id: 2,
        number: 4,
        title: "private bot",
        ...{ author: { login: "dependabot[bot]" } },
      },
    ])
  )
  mocks.open.mockReset().mockResolvedValue({ actor: { id: 11 }, threadId: "t" })
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const mount = () =>
    render(() => (
      <QueryClientProvider client={client}>
        <div class="code-surface-main">
          <PersonalPullRequests />
        </div>
      </QueryClientProvider>
    ))
  const view = mount()
  await screen.findByText("private bot")
  await fireEvent.click(screen.getByText("Hide bots"))
  await fireEvent.input(screen.getByRole("searchbox"), {
    target: { value: "private" },
  })
  const list = view.container.querySelector(".personal-prs-list")!
  list.scrollTop = 121
  await fireEvent.click(screen.getByText(pr.title))
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("t"))
  view.unmount()
  const next = mount()
  expect(await screen.findByRole("searchbox")).toHaveValue("private")
  expect(screen.queryByText("private bot")).toBeNull()
  await waitFor(() =>
    expect(next.container.querySelector(".personal-prs-list")?.scrollTop).toBe(
      121
    )
  )
})

it("advances in the displayed order and remembers an expanded inbox", async () => {
  mocks.uid = () => "alice"
  mocks.version = () => 1
  mocks.connected = () => true
  mocks.reauthorizationRequired = () => false
  mocks.graphStatus = () => "main"
  mocks.connection = () => ({ id: "alice-connection", githubUserId: 11 })
  mocks.list.mockResolvedValue(page([]))
  mocks.conversations.mockResolvedValue({
    items: [
      { ...pr, id: "first", title: "First open", number: 10, state: "open" },
      {
        ...pr,
        id: "settled",
        title: "Settled change",
        number: 11,
        state: "merged",
      },
      { ...pr, id: "second", title: "Second open", number: 12, state: "open" },
    ],
    incomplete: false,
    hasMore: false,
  })
  mocks.open
    .mockReset()
    .mockResolvedValue({ actor: { id: 11 }, threadId: "first" })
  mocks.navigate.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PersonalPullRequests />
    </QueryClientProvider>
  ))
  await fireEvent.click(await screen.findByText("Expand inbox"))
  await fireEvent.click(screen.getByRole("button", { name: "Conversations" }))
  await fireEvent.click(await screen.findByText("First open"))
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("first"))
  const queue = readQueue(client, queueIdentity("alice", 1, mocks.connection()))
  expect(queue?.remaining.map((row) => row.number)).toEqual([12, 11])
  expect(queue?.focused).toBe(true)
})
