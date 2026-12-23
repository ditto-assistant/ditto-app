/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"

import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentAccount } from "@/api/agentAccounts"

const mockSetThreadsMutate = vi.fn()
const mockRefetch = vi.fn()
const mockLoadMore = vi.fn()
const mockSearchRetry = vi.fn()
let optionQuery: () => string
let optionEnabled: () => boolean
const searchOptions = {
  rows: [] as { id: string; title: string }[],
  hasNext: false,
  error: false,
}

// Non-reactive on purpose (same pattern as ThreadSidebarContent.test.tsx):
// handlers read the query object at click time, so flipping `status` after a
// render leaves the already-rendered options in the DOM — exactly the
// defense-in-depth scenario the handler guards must survive.
const threadsState = {
  status: "pending" as "pending" | "error" | "success",
  threadIds: [] as string[],
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    Bot: Icon,
    Check: Icon,
    ChevronDown: Icon,
    Pause: Icon,
    Play: Icon,
    Search: Icon,
    Trash2: Icon,
  }
})

// Render the popover inline so its content is always in the document.
vi.mock("@/components/ui/popover", () => ({
  Popover: (props: {
    children: JSX.Element
    onOpenChange: (open: boolean) => void
  }) => (
    <>
      <button onClick={() => props.onOpenChange(true)}>Open picker</button>
      {props.children}
    </>
  ),
  PopoverTrigger: (props: {
    children: JSX.Element
    disabled?: boolean
    "aria-label"?: string
  }) => (
    <button
      type="button"
      disabled={props.disabled}
      aria-label={props["aria-label"]}
    >
      {props.children}
    </button>
  ),
  PopoverContent: (props: { children: JSX.Element }) => (
    <div>{props.children}</div>
  ),
  PopoverPortal: (props: { children: JSX.Element }) => <>{props.children}</>,
}))

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreadSearch: (
    query: () => string,
    options: { enabled: () => boolean; includeEmpty: boolean }
  ) => {
    optionQuery = query
    optionEnabled = options.enabled
    return {
      sessions: () => {
        query()
        return options.enabled() ? searchOptions.rows : []
      },
      isFetching: () => false,
      isError: () => searchOptions.error,
      hasNextPage: () => searchOptions.hasNext,
      fetchNextPage: mockLoadMore,
      refetch: mockSearchRetry,
    }
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))

vi.mock("@/hooks/useAgentAccounts", () => ({
  getAgentDisplayName: (agent: { agentCaller?: string }) =>
    agent.agentCaller ?? "Agent",
  useAgentAccountsList: () => ({ isPending: true, data: undefined }),
  useAgentThreads: () => ({
    get isPending() {
      return threadsState.status === "pending"
    },
    get isError() {
      return threadsState.status === "error"
    },
    get isSuccess() {
      return threadsState.status === "success"
    },
    get data() {
      return threadsState.status === "success"
        ? { threadIds: threadsState.threadIds }
        : undefined
    },
    refetch: mockRefetch,
  }),
  useSetAgentThreads: () => ({
    mutate: mockSetThreadsMutate,
    isPending: false,
  }),
  usePauseAgentAccount: () => ({ mutate: vi.fn(), isPending: false }),
  useResumeAgentAccount: () => ({ mutate: vi.fn(), isPending: false }),
  useRevokeAgentAccount: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateAgentAccount: () => ({ mutate: vi.fn(), isPending: false }),
}))

import { ReadableThreadsPicker } from "@/components/modals/Settings/AgentAccountsManager"
import type { JSX } from "@solidjs/web"

const agent = {
  id: "agent-1",
  status: "active",
  readonly: false,
  claimedAt: null,
  lastUsedAt: null,
} as unknown as AgentAccount

const sessions = [
  { id: "t-1", title: "Alpha" },
  { id: "t-2", title: "Beta" },
]

const renderPicker = () =>
  render(() => (
    <ReadableThreadsPicker agent={agent} sessions={sessions} disabled={false} />
  ))

describe("ReadableThreadsPicker", () => {
  beforeEach(() => {
    threadsState.status = "pending"
    threadsState.threadIds = []
    mockSetThreadsMutate.mockClear()
    mockRefetch.mockClear()
    mockLoadMore.mockClear()
    mockSearchRetry.mockClear()
    searchOptions.rows = []
    searchOptions.hasNext = false
    searchOptions.error = false
  })

  it("searches older threads on demand without a globally loaded session list", async () => {
    threadsState.status = "success"
    threadsState.threadIds = ["already-granted"]
    searchOptions.rows = [{ id: "founder-ops", title: "FounderOps" }]
    searchOptions.hasNext = true
    render(() => <ReadableThreadsPicker agent={agent} disabled={false} />)
    expect(optionEnabled()).toBe(false)
    await fireEvent.click(screen.getByRole("button", { name: "Open picker" }))
    expect(optionEnabled()).toBe(true)
    const input = screen.getByLabelText("Search threads")
    await fireEvent.input(input, { target: { value: "Founder" } })
    expect(optionQuery()).toBe("Founder")
    await fireEvent.click(screen.getByRole("option", { name: "FounderOps" }))
    expect(mockSetThreadsMutate).toHaveBeenCalledWith({
      id: "agent-1",
      threadIds: ["already-granted", "founder-ops"],
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more threads" })
    )
    expect(mockLoadMore).toHaveBeenCalledOnce()
  })

  it("keeps known options visible with scoped retry after search failure", async () => {
    threadsState.status = "success"
    searchOptions.error = true
    renderPicker()
    expect(screen.getByRole("option", { name: "Alpha" })).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry thread search" })
    )
    expect(mockSearchRetry).toHaveBeenCalledOnce()
  })

  it("shows a loading state with no clickable options while the allow-list is pending", async () => {
    renderPicker()

    expect(screen.getByText("Loading...")).toBeInTheDocument()
    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0)
    expect(screen.queryAllByRole("option")).toHaveLength(0)
    expect(screen.queryByText("Clear all")).toBeNull()
    expect(mockSetThreadsMutate).not.toHaveBeenCalled()
  })

  it("shows a retryable error state with no clickable options on load failure", async () => {
    threadsState.status = "error"

    renderPicker()

    expect(screen.getByText("Unavailable")).toBeInTheDocument()
    expect(
      screen.getByText("Couldn't load this agent's thread grants.")
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("option")).toHaveLength(0)
    expect(screen.queryByText("Clear all")).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    expect(mockSetThreadsMutate).not.toHaveBeenCalled()
  })

  it("toggles a thread against the loaded allow-list once the query succeeds", async () => {
    threadsState.status = "success"
    threadsState.threadIds = ["t-1"]

    renderPicker()

    expect(screen.getByText("1 thread")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("option", { name: "Beta" }))
    expect(mockSetThreadsMutate).toHaveBeenCalledTimes(1)
    expect(mockSetThreadsMutate).toHaveBeenCalledWith({
      id: "agent-1",
      threadIds: ["t-1", "t-2"],
    })

    mockSetThreadsMutate.mockClear()
    await fireEvent.click(screen.getByText("Clear all"))
    expect(mockSetThreadsMutate).toHaveBeenCalledWith({
      id: "agent-1",
      threadIds: [],
    })
  })

  it("never mutates from clicks after the query falls back to pending or error (defense in depth)", async () => {
    threadsState.status = "success"
    threadsState.threadIds = ["t-1"]

    renderPicker()

    // Options and "Clear all" are already in the DOM. Flip the (deliberately
    // non-reactive) query state so the handlers see a not-yet-successful
    // query even though the stale UI is still clickable.
    threadsState.status = "pending"
    await fireEvent.click(screen.getByRole("option", { name: "Beta" }))
    await fireEvent.click(screen.getByText("Clear all"))
    expect(mockSetThreadsMutate).not.toHaveBeenCalled()

    threadsState.status = "error"
    await fireEvent.click(screen.getByRole("option", { name: "Beta" }))
    await fireEvent.click(screen.getByText("Clear all"))
    expect(mockSetThreadsMutate).not.toHaveBeenCalled()
  })
})
