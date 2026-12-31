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
import { CodeRoutersSection } from "./CodeRoutersSection"

const mocks = vi.hoisted(() => ({
  routers: () => [] as ChatAgent[],
  directoryPending: (() => false) as () => boolean,
  directoryError: (() => false) as () => boolean,
  refetchDirectory: vi.fn(),
  nextDirectory: vi.fn(),
  moreDirectory: false,
  busy: (() => false) as () => boolean,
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
  uid: "user-1",
}))

vi.mock("@/components/shell/agentPane", () => ({
  useAgentPaneDirectory: () => ({
    routers: () => mocks.routers(),
    directory: {
      isPending: () => mocks.directoryPending(),
      isError: () => mocks.directoryError(),
      refetch: () => mocks.refetchDirectory(),
      hasNextPage: () => mocks.moreDirectory,
      isFetching: () => mocks.busy(),
      fetchNextPage: () => mocks.nextDirectory(),
    },
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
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
  default: (props: {
    session: Session
    isMain?: boolean
    mainLabel?: string
  }) => (
    <button
      type="button"
      data-main={String(!!props.isMain)}
      aria-label={`Chat actions for ${props.mainLabel ?? props.session.title}`}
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
  mocks.routers = () => []
  mocks.directoryPending = () => false
  mocks.directoryError = () => false
  mocks.refetchDirectory.mockReset()
  mocks.moreDirectory = false
  mocks.busy = () => false
  mocks.nextDirectory.mockReset()
  mocks.activeThreadId = null
  mocks.sessions = []
  mocks.scopedRows = {}
  mocks.scopedHasMore = new Set()
  mocks.scopedPending = new Set()
  mocks.scopedError = new Set()
  mocks.uid = "user-1"
  mocks.isDesktop = true
  mocks.fetchNextPage.mockReset()
  mocks.refetchLane.mockReset()
  mocks.registerThreadMetadata.mockReset()
  mocks.openThread.mockReset()
  mocks.clearCodeTask.mockReset()
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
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
    mocks.routers = () => [laptop, ci]
    mocks.scopedRows["inference:laptop"] = [
      makeSession("inference:laptop", {
        title: "inference:laptop",
        agentId: "inference:laptop",
      }),
      makeSession("laptop-untitled", {
        title: "   ",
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

    await fireEvent.click(
      within(section).getByRole("button", { name: /Routers/ })
    )
    flush()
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
      within(threadsRegion).getByRole("button", { name: /^Main thread/ })
    ).toBeVisible()
    expect(
      within(threadsRegion).getByRole("button", { name: /^Untitled chat/ })
    ).toBeVisible()
    const runBtn = within(threadsRegion).getByRole("button", {
      name: /^Fix router retry backoff/,
    })
    expect(runBtn).toBeVisible()
    expect(runBtn.textContent).toContain("Claude Code")
    expect(within(threadsRegion).queryByText("Old archived run")).toBeNull()
    expect(within(threadsRegion).queryByText("Ditto Code job")).toBeNull()

    expect(
      within(threadsRegion).getByRole("button", {
        name: "Chat actions for Main thread",
      })
    ).toHaveAttribute("data-main", "true")
    expect(
      within(threadsRegion).getByRole("button", {
        name: "Chat actions for Fix router retry backoff",
      })
    ).toHaveAttribute("data-main", "false")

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
    expect(threadsRegion).toBeInTheDocument()
    await fireEvent.click(sectionToggle)
    flush()
    expect(threadsRegion).toBeVisible()
  })

  it("rearms a failed directory read after recovery without looping on success", () => {
    const [busy, setBusy] = createSignal(false)
    const [failed, setFailed] = createSignal(false)
    mocks.moreDirectory = true
    mocks.busy = busy
    mocks.directoryError = failed
    render(() => <CodeRoutersSection />)
    expect(mocks.nextDirectory).toHaveBeenCalledOnce()
    setBusy(true)
    flush()
    setFailed(true)
    setBusy(false)
    flush()
    expect(mocks.nextDirectory).toHaveBeenCalledOnce()
    setFailed(false)
    flush()
    expect(mocks.nextDirectory).toHaveBeenCalledTimes(2)
    setBusy(true)
    flush()
    setBusy(false)
    flush()
    expect(mocks.nextDirectory).toHaveBeenCalledTimes(2)
  })

  it("archives only selected shortcuts, keeps search and restores after reload", async () => {
    const rows = Array.from({ length: 43 }, (_, i) =>
      makeRouter("inference:r" + i, { name: "router-" + i })
    )
    mocks.routers = () => rows
    const [query, setQuery] = createSignal("")
    const first = render(() => <CodeRoutersSection searchQuery={query} />)
    const click = async (name: string | RegExp) => {
      await fireEvent.click(screen.getByRole("button", { name }))
      flush()
    }
    expect(screen.getByRole("button", { name: /Routers/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    await click("Manage Router shortcuts")
    await click("Select all")
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(43)
    await click("Archive (43)")
    await click(/Routers/)
    expect(screen.queryByRole("button", { name: /router-42/ })).toBeNull()
    setQuery("router-42")
    flush()
    expect(screen.getByRole("button", { name: /router-42/ })).toBeVisible()
    await click(/Routers/)
    setQuery("router-4")
    flush()
    expect(screen.getByRole("button", { name: /Routers/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    first.unmount()
    mocks.uid = "user-2"
    const other = render(() => <CodeRoutersSection />)
    await click(/Routers/)
    expect(screen.getByRole("button", { name: /router-42/ })).toBeVisible()
    other.unmount()
    mocks.uid = "user-1"
    rows.push(makeRouter("inference:new", { name: "New endpoint" }))
    render(() => <CodeRoutersSection />)
    await click(/Routers/)
    expect(screen.getByRole("button", { name: /New endpoint/ })).toBeVisible()
    expect(screen.queryByRole("button", { name: /router-42/ })).toBeNull()
    await click("Archived shortcuts (43)")
    await click("Select all")
    await click("Restore (43)")
    expect(screen.getByRole("button", { name: /router-42/ })).toBeVisible()
  })
  it("reveals the active Router on a direct link", () => {
    mocks.routers = () => [makeRouter("inference:dev", { name: "dev" })]
    mocks.activeThreadId = "inference:dev"
    render(() => <CodeRoutersSection />)
    expect(screen.getByRole("button", { name: /dev/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
  })

  it("reports error status with a retry action when the directory fails with no Routers", async () => {
    mocks.directoryError = () => true
    const onStatusChange = vi.fn()
    render(() => <CodeRoutersSection onStatusChange={onStatusChange} />)

    expect(onStatusChange).toHaveBeenLastCalledWith("error")
    const errorStatus = screen.getByTestId("code-routers-error")
    expect(errorStatus).toBeVisible()
    await fireEvent.click(
      within(errorStatus).getByRole("button", { name: "Retry" })
    )
    expect(mocks.refetchDirectory).toHaveBeenCalledOnce()
  })

  it("keeps aria-controls and thread region IDs collision-free for punctuation-distinct Router IDs", async () => {
    mocks.routers = () => [
      makeRouter("inference:a.b", { name: "Router dot" }),
      makeRouter("inference:a-b", { name: "Router dash" }),
    ]
    render(() => <CodeRoutersSection />)

    await fireEvent.click(screen.getByRole("button", { name: /Routers/ }))
    flush()
    const dotBtn = screen.getByRole("button", { name: /Router dot/ })
    const dashBtn = screen.getByRole("button", { name: /Router dash/ })
    await fireEvent.click(dotBtn)
    await fireEvent.click(dashBtn)
    flush()

    const dotControls = dotBtn.getAttribute("aria-controls")
    const dashControls = dashBtn.getAttribute("aria-controls")
    expect(dotControls).toBeTruthy()
    expect(dashControls).toBeTruthy()
    expect(dotControls).not.toBe(dashControls)
    expect(document.getElementById(dotControls!)).toBeTruthy()
    expect(document.getElementById(dashControls!)).toBeTruthy()
  })
})
