import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { clearFocusedCodeRouter, focusCodeRouter } from "./codeModeState"
import { CodeRoutersSection } from "./CodeRoutersSection"

const mocks = vi.hoisted(() => ({
  routers: [] as ChatAgent[],
  directoryPending: false,
  activeThreadId: null as string | null,
  sessions: [] as Session[],
  scopedRows: {} as Record<string, Session[]>,
  scopedHasMore: new Set<string>(),
  scopedPending: new Set<string>(),
  scopedError: new Set<string>(),
  fetchNextPage: vi.fn(),
  refetchLane: vi.fn(),
  registerThreadMetadata: vi.fn(),
  openThread: vi.fn(),
  clearCodeTask: vi.fn(),
  isDesktop: true,
}))

vi.mock("@/components/shell/agentPane", () => ({
  useAgentPaneDirectory: () => ({
    routers: () => mocks.routers,
    directory: {
      isPending: () => mocks.directoryPending,
    },
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ kgID: "" }),
}))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => mocks.sessions,
    registerThreadMetadata: mocks.registerThreadMetadata,
  }),
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: () => false,
  }),
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: (options: {
    agentId?: () => string
    enabled?: () => boolean
  }) => {
    const id = () => options.agentId?.() ?? ""
    return {
      sessions: () =>
        options.enabled?.() ? (mocks.scopedRows[id()] ?? []) : [],
      isPending: () => mocks.scopedPending.has(id()),
      isFetching: () => false,
      isError: () => mocks.scopedError.has(id()),
      hasNextPage: () => mocks.scopedHasMore.has(id()),
      fetchNextPage: () => mocks.fetchNextPage(id()),
      refetch: () => mocks.refetchLane(id()),
      isSearchPending: () => false,
    }
  },
}))
vi.mock("@/components/shell/ThreadRowMenu", () => ({
  default: (props: { session: Session }) => (
    <button
      type="button"
      aria-label={`Chat actions for ${props.session.title}`}
    >
      Actions
    </button>
  ),
}))
vi.mock("@/components/shell/contextMenus/useSidebarContextMenus", () => ({
  useSidebarContextMenus: () => ({
    openThreadContextMenu: vi.fn(),
  }),
}))
vi.mock("./codeModeState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./codeModeState")>()
  return {
    ...actual,
    clearCodeTask: (...args: unknown[]) => mocks.clearCodeTask(...args),
  }
})

const makeRouter = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent =>
  ChatAgentSchema.parse({
    id,
    kind: "chat",
    name: id,
    mainThreadId: id,
    status: "active",
    ...extra,
  })

const makeSession = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  type: "external",
  title: id,
  status: "active",
  pinned: false,
  metadata: {
    kind: "inference_endpoint",
    inference: { endpointId: "ep-1", slug: "laptop" },
  },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  ...extra,
})

beforeEach(() => {
  mocks.routers = []
  mocks.directoryPending = false
  mocks.activeThreadId = null
  mocks.sessions = []
  mocks.scopedRows = {}
  mocks.scopedHasMore = new Set()
  mocks.scopedPending = new Set()
  mocks.scopedError = new Set()
  mocks.isDesktop = true
  mocks.fetchNextPage.mockReset()
  mocks.refetchLane.mockReset()
  mocks.registerThreadMetadata.mockReset()
  mocks.openThread.mockReset()
  mocks.clearCodeTask.mockReset()
  clearFocusedCodeRouter()
})

afterEach(() => {
  cleanup()
  clearFocusedCodeRouter()
})

describe("CodeRoutersSection", () => {
  it("renders nothing and reports empty when there are no Router endpoints", () => {
    const onStatusChange = vi.fn()
    render(() => <CodeRoutersSection onStatusChange={onStatusChange} />)
    expect(screen.queryByTestId("code-routers-section")).toBeNull()
    expect(onStatusChange).toHaveBeenLastCalledWith("empty")
  })

  it("lists inference: Router endpoints in the Code tab, expands per-Router threads, and opens threads", async () => {
    const laptop = makeRouter("inference:laptop", {
      name: "inference:laptop",
      unreadMessages: 2,
    })
    const ci = makeRouter("external:inference-1c27d0000000", {
      name: "CI runner",
      metadata: { inference: { endpointId: "ep-ci", slug: "ci" } },
    })
    mocks.routers = [laptop, ci]
    mocks.scopedRows["inference:laptop"] = [
      makeSession("inference:laptop", {
        title: "inference:laptop",
        agentId: "inference:laptop",
      }),
      makeSession("laptop-run-1", {
        title: "Fix router retry backoff",
        agentId: "inference:laptop",
        metadata: {
          kind: "inference_endpoint",
          inference: {
            endpointId: "ep-laptop",
            slug: "laptop",
            session: "s1",
            harness: "claude-code",
          },
        },
      }),
      makeSession("laptop-archived", {
        title: "Old archived run",
        agentId: "inference:laptop",
        status: "archived",
      }),
      makeSession("laptop-code-job", {
        title: "Ditto Code job",
        agentId: "inference:laptop",
        metadata: {
          codeTask: { jobId: "job-99" },
        },
      }),
    ]
    mocks.scopedHasMore.add("inference:laptop")

    const onNavigate = vi.fn()
    const onStatusChange = vi.fn()
    render(() => (
      <CodeRoutersSection
        onNavigate={onNavigate}
        onStatusChange={onStatusChange}
      />
    ))

    const section = screen.getByTestId("code-routers-section")
    expect(section).toBeVisible()
    expect(onStatusChange).toHaveBeenLastCalledWith("has-routers")

    // Display names strip the `inference:` prefix.
    const laptopToggle = within(section).getByRole("button", {
      name: /laptop/,
    })
    expect(laptopToggle).toHaveAttribute("aria-expanded", "false")
    expect(laptopToggle).toHaveAttribute(
      "data-code-router-id",
      "inference:laptop"
    )
    expect(section.textContent).not.toContain("inference:laptop")
    expect(
      within(section).getByRole("button", { name: /CI runner/ })
    ).toBeVisible()

    // Expanding loads and renders per-Router threads (excluding archived and Code jobs).
    await fireEvent.click(laptopToggle)
    flush()
    expect(laptopToggle).toHaveAttribute("aria-expanded", "true")

    const threadsRegion = screen.getByRole("region", { name: "laptop threads" })
    expect(
      within(threadsRegion).getByRole("button", { name: /Main thread/ })
    ).toBeVisible()
    const runBtn = within(threadsRegion).getByRole("button", {
      name: /^Fix router retry backoff/,
    })
    expect(runBtn).toBeVisible()
    expect(runBtn.textContent).toContain("Claude Code")
    expect(within(threadsRegion).queryByText("Old archived run")).toBeNull()
    expect(within(threadsRegion).queryByText("Ditto Code job")).toBeNull()

    // Pagination button loads more threads.
    await fireEvent.click(
      within(threadsRegion).getByRole("button", { name: "Load more threads" })
    )
    expect(mocks.fetchNextPage).toHaveBeenCalledWith("inference:laptop")

    // Clicking a Router thread registers metadata, clears job selection, and opens it.
    await fireEvent.click(runBtn)
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: "laptop-run-1" }),
      [laptop]
    )
    expect(mocks.clearCodeTask).toHaveBeenCalledWith("user-1", "")
    expect(mocks.openThread).toHaveBeenCalledWith("laptop-run-1")
    expect(onNavigate).toHaveBeenCalledOnce()

    // Collapsing the Routers section hides the body cleanly.
    const sectionToggle = within(section).getByRole("button", {
      name: /Routers/,
    })
    const listBody = document.getElementById("code-routers-list")
    expect(sectionToggle).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(sectionToggle)
    flush()
    expect(sectionToggle).toHaveAttribute("aria-expanded", "false")
    expect(listBody).toHaveAttribute("hidden")
    expect(listBody).toHaveStyle({ display: "none" })
  })

  it("auto-expands a Router requested via focusCodeRouter and filters by searchQuery", () => {
    const work = makeRouter("inference:work", { name: "inference:work" })
    const dev = makeRouter("inference:dev", { name: "inference:dev" })
    mocks.routers = [work, dev]
    mocks.scopedRows["inference:dev"] = [
      makeSession("dev-t1", { title: "Debug build", agentId: "inference:dev" }),
    ]

    const [query, setQuery] = createSignal("")
    render(() => <CodeRoutersSection searchQuery={query} />)

    focusCodeRouter("inference:dev")
    flush()
    expect(screen.getByRole("button", { name: /dev/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    expect(screen.getByRole("button", { name: /^Debug build/ })).toBeVisible()

    // Filtering hides non-matching Routers.
    setQuery("work")
    flush()
    expect(screen.getByRole("button", { name: /work/ })).toBeVisible()
    expect(screen.queryByRole("button", { name: /^dev/ })).toBeNull()
  })
})
