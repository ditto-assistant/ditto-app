import { flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { setTestFlags } from "@/test/featureFlags"

const mocks = vi.hoisted(() => ({
  openTodoBoard: vi.fn(),
  activeAlias: "main",
  activeGraphState: { status: "main", label: "Personal Space" } as {
    status: "main" | "resolved" | "loading" | "missing"
    label: string
  },
  activeWorkspace: vi.fn(),
  companiesPending: false,
  companies: [] as Array<{
    id: string
    name: string
    slug: string
    kind: string
    role: string
  }>,
  createSpaceMutate: vi.fn(),
  createSpacePending: false,
  error: vi.fn(),
  isFetching: vi.fn(),
  isPending: vi.fn(),
  refetch: vi.fn(),
  planTier: 0,
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  selectWorkspace: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  sharedWorkspaces: vi.fn(),
  track: vi.fn(),
  workspaces: vi.fn(),
}))

vi.mock("@/hooks/useWorkspaceDirectory", async () => {
  const actual = await vi.importActual<
    typeof import("@/hooks/useWorkspaceDirectory")
  >("@/hooks/useWorkspaceDirectory")
  return {
    ...actual,
    useWorkspaceDirectory: () => mocks,
  }
})

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAppStore", () => ({
  useCreateSpace: () => ({
    get isPending() {
      return mocks.createSpacePending
    },
    mutate: mocks.createSpaceMutate,
  }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    get isPending() {
      return mocks.companiesPending
    },
    get status() {
      return mocks.companiesPending ? "pending" : "success"
    },
    fetchStatus: "idle",
    get dataUpdatedAt() {
      return mocks.companiesPending ? 0 : 1
    },
    get data() {
      return mocks.companiesPending ? undefined : { companies: mocks.companies }
    },
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "viewer" }) }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isPending: false,
    isLoading: false,
    status: "success",
    fetchStatus: "idle",
    dataUpdatedAt: 1,
    data: { planTier: mocks.planTier },
  }),
}))

vi.mock("@/lib/hotkeys", () => ({ createHotkey: vi.fn() }))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openTodoBoard: mocks.openTodoBoard }),
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.activeAlias,
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate === requested,
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.activeGraphState,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

const copy = vi.hoisted(() => ({
  text: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copy.text,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: copy.success, error: copy.error },
}))

import "@/components/spaces/SpaceSwitcherDialog"
import WorkspaceStrip from "./WorkspaceStrip"

function graph(
  overrides: Partial<AccessibleKnowledgeGraph> = {}
): AccessibleKnowledgeGraph {
  return {
    alias: "main",
    kgID: "",
    isMain: true,
    appID: "",
    canRead: true,
    canWrite: true,
    name: "",
    owned: true,
    isCompanyMain: false,
    graphSlug: "",
    mode: "personal",
    role: "owner",
    ...overrides,
  }
}

const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^Memory:/ }))
  flush()
  await vi.advanceTimersByTimeAsync(50)
  flush()
}

const switcher = () => screen.getByRole("dialog", { name: "Switch Space" })

const selectMenuItem = async (item: HTMLElement) => {
  fireEvent.click(item)
  flush()
  await vi.advanceTimersByTimeAsync(50)
  flush()
}

describe("WorkspaceStrip", () => {
  const personal = graph()
  const company = graph({
    alias: "acme",
    kgID: "app_acme_user",
    isMain: false,
    companyID: "company-1",
    companyName: "Acme",
    name: "Acme Ops",
    owned: false,
    mode: "company",
  })
  const nested = graph({
    alias: "acme/ditto/subnet",
    kgID: "app_subnet_user",
    isMain: false,
    companyID: "company-1",
    companyName: "Acme",
    graphPath: "ditto/subnet",
    graphSlug: "subnet",
    name: "subnet",
    owned: false,
    mode: "company",
  })
  const readOnly = graph({
    alias: "@ada",
    kgID: "app_ada_other",
    isMain: false,
    name: "Ada's notes",
    owned: false,
    canWrite: false,
    mode: "shared",
  })

  beforeEach(() => {
    vi.useFakeTimers()
    setTestFlags({})
    localStorage.clear()
    mocks.openTodoBoard.mockReset()
    mocks.setSettingsSurfaceTab.mockReset()
    mocks.activeAlias = "main"
    mocks.activeGraphState = { status: "main", label: "Personal Space" }
    mocks.companiesPending = false
    mocks.companies = []
    mocks.createSpacePending = false
    mocks.createSpaceMutate.mockReset()
    mocks.requestSettings.mockReset()
    mocks.setActiveGraphAlias.mockReset()
    mocks.track.mockReset()
    const [active, setActive] = createSignal(personal)
    mocks.activeWorkspace.mockImplementation(active)
    mocks.error.mockReturnValue(null)
    mocks.isFetching.mockReturnValue(false)
    mocks.isPending.mockReturnValue(false)
    mocks.refetch.mockResolvedValue(undefined)
    mocks.sharedWorkspaces.mockReturnValue([company, nested, readOnly])
    mocks.workspaces.mockReturnValue([personal, company, nested, readOnly])
    mocks.selectWorkspace.mockImplementation(setActive)
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    flush()
    vi.useRealTimers()
    setTestFlags({})
    document.body.innerHTML = ""
  })

  it("names the active memory on the trigger with prod's vocabulary", async () => {
    render(() => <WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    // No Life/Work axis: switching happens in the switcher, not a segmented pill.
    expect(
      screen.queryByRole("button", { name: "Life" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Work" })
    ).not.toBeInTheDocument()
  })

  it("closes from its close button", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()

    const menu = switcher()
    fireEvent.click(
      within(menu).getByRole("button", { name: "Close Space switcher" })
    )
    flush()
    vi.runAllTimers()
    flush()

    expect(
      screen.queryByRole("dialog", { name: "Switch Space" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("groups personal and shared Spaces and says what each one is", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()

    const menu = within(switcher())
    const names = (group: string) =>
      within(menu.getByRole("group", { name: group }))
        .getAllByRole("option")
        .map((option) => option.getAttribute("aria-label"))
    // DITTO-1991: the subtitle says what the Space holds, not "memory".
    expect(names("Personal")).toEqual([
      "Personal Space, Your own agents, chats, and memories, Current Space",
    ])
    expect(names("Acme")).toEqual(["Acme Ops", "subnet, Inside ditto"])
    expect(names("Subscribed")).toEqual(["Ada's notes, @ada · Read-only"])
    expect(
      menu
        .getAllByRole("option")
        .filter((option) => option.hasAttribute("aria-current"))
    ).toHaveLength(1)
  })

  it("switches through the real workspace selection interface", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()
    await selectMenuItem(
      within(switcher()).getByRole("option", { name: "Acme Ops" })
    )

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(mocks.track).toHaveBeenCalledWith("graph_switcher", {
      action: "switch",
      readonly: false,
    })
    expect(
      screen.queryByRole("dialog", { name: "Switch Space" })
    ).not.toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: /^Memory: Acme Ops/ })
        .querySelector('[data-v2-icon="memory-dropdown-graph"]')
    ).toHaveAttribute("data-v2-provided-icon", "memory-dropdown-brain-chip")
  })

  const field = () => within(switcher()).getByRole("combobox")
  const type = (value: string) => {
    fireEvent.input(field(), { target: { value } })
    flush()
  }
  const press = async (key: string) => {
    fireEvent.keyDown(field(), { key })
    flush()
    await vi.advanceTimersByTimeAsync(50)
    flush()
  }

  it("opens a Space from the keyboard alone", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()
    expect(field()).toHaveFocus()
    type("sub")
    const option = within(switcher()).getByRole("option")
    expect(option).toHaveAccessibleName("subnet, Inside ditto")
    expect(field()).toHaveAttribute("aria-activedescendant", option.id)
    await press("Enter")
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(nested)
  })

  it("clears the search on Escape before it closes", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()
    type("sub")
    await press("Escape")
    expect(field()).toHaveValue("")
    expect(within(switcher()).getAllByRole("option")).toHaveLength(4)
    await press("Escape")
    expect(
      screen.queryByRole("dialog", { name: "Switch Space" })
    ).not.toBeInTheDocument()
  })

  it("offers to create what a search did not find, already named", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()
    type("Garden")
    expect(within(switcher()).queryAllByRole("option")).toHaveLength(0)
    await press("Enter")
    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    expect(within(dialog).getByLabelText("New Space name")).toHaveValue(
      "Garden"
    )
  })

  it("starts on the Space before this one, so Enter goes back", async () => {
    mocks.selectWorkspace(company)
    flush()
    render(() => <WorkspaceStrip />)
    flush()
    mocks.selectWorkspace(personal)
    mocks.selectWorkspace.mockClear()
    flush()
    await openMenu()
    expect(
      within(
        within(switcher()).getByRole("group", { name: "Recent Spaces" })
      ).getAllByRole("button")
    ).toHaveLength(1)
    await press("Enter")
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
  })

  it("shows the same Spaces as a list, and remembers that", async () => {
    const view = render(() => <WorkspaceStrip />)
    await openMenu()
    await selectMenuItem(
      within(switcher()).getByRole("button", { name: "Show as list" })
    )
    const options = within(switcher()).getAllByRole("option")
    expect(options).toHaveLength(4)
    await press("ArrowDown")
    await press("Enter")
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    view.unmount()
    render(() => <WorkspaceStrip />)
    await openMenu()
    expect(
      within(switcher()).getByRole("button", { name: "Show as list" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("sends a locked New company to Plans & usage", async () => {
    render(() => <WorkspaceStrip />)
    await openMenu()
    await selectMenuItem(
      within(switcher()).getByRole("button", { name: "New company" })
    )
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
    expect(mocks.track).toHaveBeenCalledWith("graph_switcher", {
      action: "new_company",
      locked: true,
    })
  })

  it("opens another Space's to-dos by going there first", async () => {
    setTestFlags({ todo_boards: true })
    render(() => <WorkspaceStrip />)
    await openMenu()
    type("Acme Ops")
    await selectMenuItem(
      within(switcher()).getByRole("button", { name: "Open to-dos" })
    )
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(mocks.openTodoBoard).toHaveBeenCalledOnce()
    expect(mocks.selectWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.openTodoBoard.mock.invocationCallOrder[0]
    )
  })

  it("still renders when main memory is the only graph", async () => {
    mocks.sharedWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal])
    render(() => <WorkspaceStrip />)

    // Hiding it would make a newly shared graph undiscoverable, and would leave
    // the shell without a name for the memory you are in.
    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
  })

  it("paints Personal Space immediately while the directory loads, and shows loading feedback for non-main spaces and inside the menu", async () => {
    mocks.activeAlias = "main"
    mocks.isPending.mockReturnValue(true)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    const { unmount } = render(() => <WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    await openMenu()
    expect(within(switcher()).getByRole("status")).toHaveTextContent(
      "Loading Spaces"
    )
    unmount()

    mocks.activeAlias = "acme-ops"
    render(() => <WorkspaceStrip />)
    expect(
      screen.getByRole("button", { name: /^Memory: Loading memory/ })
    ).toBeVisible()
    mocks.activeAlias = "main"
  })

  it("keeps the open menu and trigger mounted as pending memories arrive", async () => {
    const [pending, setPending] = createSignal(true)
    const [rows, setRows] = createSignal<AccessibleKnowledgeGraph[]>([])
    mocks.isPending.mockImplementation(pending)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockImplementation(rows)
    render(() => <WorkspaceStrip compact />)

    const trigger = screen.getByRole("button", { name: /^Memory:/ })
    await openMenu()
    const menu = switcher()
    expect(within(menu).getByRole("status")).toHaveTextContent("Loading Spaces")
    setRows([personal, company])
    flush()
    setPending(false)
    flush()
    // The open menu hides its trigger from the accessibility tree.
    expect(document.querySelector(".workspace-trigger")).toBe(trigger)
    expect(switcher()).toBe(menu)
    expect(within(menu).getByRole("option", { name: "Acme Ops" })).toBeVisible()
    expect(within(menu).queryByText("Loading Spaces…")).toBeNull()
  })

  it("shows failed memories with a working retry and no invented choices", async () => {
    const [fetching, setFetching] = createSignal(false)
    mocks.isFetching.mockImplementation(fetching)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    mocks.error.mockReturnValue(new Error("request failed"))
    mocks.refetch.mockImplementation(() => setFetching(true))
    render(() => <WorkspaceStrip />)
    await openMenu()
    const menu = within(switcher())
    expect(menu.getByRole("status")).toHaveTextContent("Couldn’t load Spaces")
    expect(menu.queryAllByRole("option")).toHaveLength(0)
    fireEvent.click(menu.getByRole("button", { name: "Retry" }))
    flush()
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
    expect(menu.getByRole("button", { name: "Retrying…" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  it("names a link to a Space the viewer can't open Unavailable, not its raw alias", async () => {
    mocks.activeAlias = "nope-graph"
    mocks.activeGraphState = { status: "missing", label: "Unavailable Space" }
    mocks.activeWorkspace.mockReturnValue(undefined)
    render(() => <WorkspaceStrip />)
    const trigger = document.querySelector(".workspace-trigger-label")
    expect(trigger).toHaveTextContent("Unavailable Space")
    expect(trigger).not.toHaveTextContent("nope-graph")
  })

  it("keeps the raw alias on the trigger when the directory request failed", async () => {
    mocks.activeAlias = "acme-ops"
    mocks.activeGraphState = { status: "missing", label: "Unavailable Space" }
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    mocks.error.mockReturnValue(new Error("request failed"))
    render(() => <WorkspaceStrip />)
    expect(
      document.querySelector(".workspace-trigger-label")
    ).toHaveTextContent("acme-ops")
  })

  it("distinguishes a successful empty response from loading", async () => {
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <WorkspaceStrip />)
    await openMenu()
    expect(within(switcher()).getByRole("status")).toHaveTextContent(
      "No Spaces available"
    )
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("retains available choices during a failed background refresh", async () => {
    mocks.error.mockReturnValue(new Error("refresh failed"))
    mocks.isFetching.mockReturnValue(true)
    render(() => <WorkspaceStrip />)
    await openMenu()
    const menu = within(switcher())
    expect(menu.getByRole("option", { name: "Acme Ops" })).toBeVisible()
    expect(menu.queryByText(/Couldn’t load/)).toBeNull()
  })

  it("keeps a memory row mounted when fresh directory objects arrive", async () => {
    const [rows, setRows] = createSignal([personal, company])
    mocks.workspaces.mockImplementation(rows)
    render(() => <WorkspaceStrip />)
    await openMenu()
    const row = screen.getByRole("option", { name: "Acme Ops" })
    setRows([{ ...personal }, { ...company, name: "Acme Research" }])
    flush()
    expect(screen.getByRole("option", { name: "Acme Research" })).toBe(row)
  })

  it("moves focus to the search field before Retry replaces its button", async () => {
    const [pending, setPending] = createSignal(false)
    mocks.workspaces.mockReturnValue([])
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.isPending.mockImplementation(pending)
    mocks.error.mockReturnValue(new Error("request failed"))
    mocks.refetch.mockImplementation(() => setPending(true))
    render(() => <WorkspaceStrip />)
    await openMenu()
    const retry = screen.getByRole("button", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry)
    flush()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(field()).toHaveFocus()
  })

  it("keeps the shared memory dropdown available in the compact rail", async () => {
    const { container } = render(() => <WorkspaceStrip compact />)

    expect(
      container.querySelector(".workspace-context.is-compact")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    expect(
      container.querySelector(
        '.workspace-trigger [data-v2-icon="memory-dropdown"]'
      )
    ).toHaveAttribute("data-v2-provided-icon", "memory-dropdown-brain")
  })

  it("keeps the full memory name on the folded rail's icon-only trigger", async () => {
    const { container } = render(() => <WorkspaceStrip compact iconOnly />)

    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    expect(
      container.querySelector(".workspace-context.is-icon-only")
    ).toBeTruthy()
    expect(container.querySelector(".workspace-trigger-label")).toBeNull()
    expect(container.querySelector(".workspace-trigger-caret")).toBeNull()
  })

  it("offers New Space with no feature flags (dedicated_graphs is retired)", async () => {
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    const menu = within(switcher())
    expect(menu.getByRole("button", { name: "New Space" })).toBeVisible()
    expect(menu.queryByRole("button", { name: "From a template" })).toBeNull()
  })

  it("creates a Space from the menu, switches into it, and notifies onNavigate", async () => {
    setTestFlags({})
    mocks.createSpaceMutate.mockResolvedValue({
      appID: "space-eng",
      name: "Engineering",
    })
    const onNavigate = vi.fn()
    render(() => <WorkspaceStrip compact onNavigate={onNavigate} />)
    await openMenu()

    const menu = within(switcher())
    expect(menu.queryByRole("button", { name: "From a template" })).toBeNull()
    const newSpaceItem = menu.getByRole("button", { name: "New Space" })
    expect(newSpaceItem).toBeVisible()

    await selectMenuItem(newSpaceItem)

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    const input = within(dialog).getByLabelText("New Space name")
    const submit = within(dialog).getByRole("button", { name: "Create Space" })
    expect(submit).toBeDisabled()

    fireEvent.input(input, { target: { value: "  Engineering  " } })
    flush()
    expect(submit).not.toBeDisabled()

    fireEvent.click(submit)
    await Promise.resolve()
    flush()
    vi.runAllTimers()
    flush()

    expect(mocks.createSpaceMutate).toHaveBeenCalledWith("Engineering")
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("space-eng")
    expect(mocks.track).toHaveBeenCalledWith("graph_switcher", {
      action: "create_graph",
    })
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog", { name: "New Space" })).toBeNull()
  })

  it("keeps the New Space dialog open when creation fails", async () => {
    setTestFlags({})
    mocks.createSpaceMutate.mockRejectedValue(new Error("limit reached"))
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    const newSpaceItem = within(switcher()).getByRole("button", {
      name: "New Space",
    })
    await selectMenuItem(newSpaceItem)

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    const input = within(dialog).getByLabelText("New Space name")
    fireEvent.input(input, { target: { value: "Research" } })
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Space" })
    )
    await Promise.resolve()
    flush()

    expect(mocks.createSpaceMutate).toHaveBeenCalledWith("Research")
    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog", { name: "New Space" })).toBeVisible()
    expect(input).toHaveValue("Research")
  })

  it("offers the Space board independently of extraction", async () => {
    setTestFlags({ todo_boards: true, todo_extraction: false })
    render(() => <WorkspaceStrip />)
    await openMenu()
    expect(
      within(switcher()).getByRole("button", {
        name: "Open to-dos",
      })
    ).toBeVisible()
  })
  it("opens the board in the app through the surface coordinator", async () => {
    setTestFlags({ todo_boards: true })
    const onNavigate = vi.fn()
    render(() => <WorkspaceStrip compact onNavigate={onNavigate} />)
    await openMenu()
    const item = within(switcher()).getByRole("button", {
      name: "Open to-dos",
    })
    await selectMenuItem(item)
    expect(mocks.openTodoBoard).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
  })
  it("honors a board denial even when extraction is enabled", async () => {
    setTestFlags({ todo_boards: false, todo_extraction: true })
    render(() => <WorkspaceStrip />)
    await openMenu()
    expect(
      within(switcher()).queryByRole("button", {
        name: "Open to-dos",
      })
    ).toBeNull()
  })
  it("offers From a template when space_templates is enabled", async () => {
    setTestFlags({ space_templates: true })
    const onNavigate = vi.fn()
    render(() => <WorkspaceStrip compact onNavigate={onNavigate} />)
    await openMenu()

    const item = within(switcher()).getByRole("button", {
      name: "From a template",
    })
    await selectMenuItem(item)

    expect(mocks.requestSettings).toHaveBeenCalledWith("groups")
    expect(mocks.track).toHaveBeenCalledWith("graph_switcher", {
      action: "from_template",
    })
    expect(onNavigate).toHaveBeenCalledOnce()
  })

  it("prefers the refreshed access list alias over raw appID when switching into a created Space", async () => {
    setTestFlags({})
    const createdGraph = graph({
      alias: "maya/launch-qa",
      kgID: "app_space-qa_user",
      appID: "space-qa",
      isMain: false,
      name: "Launch QA",
      graphSlug: "launch-qa",
      mode: "personal",
    })
    mocks.createSpaceMutate.mockImplementation(async () => {
      mocks.workspaces.mockReturnValue([personal, createdGraph])
      return { appID: "space-qa", slug: "launch-qa", name: "Launch QA" }
    })
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    await selectMenuItem(
      within(switcher()).getByRole("button", {
        name: "New Space",
      })
    )

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    fireEvent.input(within(dialog).getByLabelText("New Space name"), {
      target: { value: "Launch QA" },
    })
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Space" })
    )
    await Promise.resolve()
    flush()

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("maya/launch-qa")
  })

  it("uses appID rather than bare slug when a personal Space is not yet in the refreshed list", async () => {
    setTestFlags({})
    mocks.createSpaceMutate.mockResolvedValue({
      appID: "legal-a1b2c3",
      slug: "legal",
      name: "Legal",
    })
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    await selectMenuItem(
      within(switcher()).getByRole("button", {
        name: "New Space",
      })
    )

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    fireEvent.input(within(dialog).getByLabelText("New Space name"), {
      target: { value: "Legal" },
    })
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Space" })
    )
    await Promise.resolve()
    flush()

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("legal-a1b2c3")
  })

  it.each(["owner", "admin"] as const)(
    "restricts owner-only Space creation for an organization %s",
    async (role) => {
      mocks.companies = [
        { id: "company-1", name: "Acme", slug: "acme", kind: "company", role },
      ]
      mocks.createSpaceMutate.mockResolvedValue({
        appID: "legal-1",
        slug: "legal",
        alias: "acme/legal",
        name: "Legal",
      })
      render(() => <WorkspaceStrip compact />)
      await openMenu()
      await selectMenuItem(
        within(switcher()).getByRole("button", {
          name: "New Space",
        })
      )
      const dialog = within(
        await screen.findByRole("dialog", { name: "New Space" })
      )
      fireEvent.input(dialog.getByLabelText("New Space name"), {
        target: { value: "Legal" },
      })
      fireEvent.change(dialog.getByTestId("create-space-location"), {
        target: { value: "company:company-1" },
      })
      flush()
      const restriction = dialog.queryByRole("checkbox", {
        name: /Organization owners only/,
      })
      if (role === "admin") {
        expect(restriction).toBeNull()
        return
      }
      expect(restriction).not.toBeChecked()
      fireEvent.click(restriction!)
      flush()
      expect(restriction).toBeChecked()
      fireEvent.click(dialog.getByRole("button", { name: "Create Space" }))
      await Promise.resolve()
      flush()
      expect(mocks.createSpaceMutate).toHaveBeenCalledWith({
        name: "Legal",
        companyId: "company-1",
        ownersOnly: true,
      })
    }
  )

  it("lets the user pick an Organization or Subspace location and description when creating a Space", async () => {
    setTestFlags({})
    mocks.companies = [
      {
        id: "company-1",
        name: "Acme",
        slug: "acme",
        kind: "company",
        role: "owner",
      },
    ]
    const sharedWritable = graph({
      alias: "friend-space-1",
      kgID: "app_friend_other",
      isMain: false,
      name: "Friend Shared",
      owned: false,
      canWrite: true,
      mode: "shared",
      role: "editor",
    })
    const guestCompanySpace = graph({
      alias: "otherorg/guest-space",
      kgID: "app_otherorg_guest",
      isMain: false,
      companyID: "company-other",
      companyName: "OtherOrg",
      name: "Guest Space",
      owned: false,
      canWrite: true,
      mode: "company",
      role: "editor",
    })
    mocks.workspaces.mockReturnValue([
      personal,
      company,
      nested,
      readOnly,
      sharedWritable,
      guestCompanySpace,
    ])
    mocks.createSpaceMutate.mockResolvedValue({
      appID: "legal-sub-1",
      slug: "legal",
      alias: "acme/ditto/subnet/legal",
      name: "Legal",
    })
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    await selectMenuItem(
      within(switcher()).getByRole("button", {
        name: "New Space",
      })
    )

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    fireEvent.input(within(dialog).getByLabelText("New Space name"), {
      target: { value: "Legal" },
    })
    const locationSelect = within(dialog).getByTestId(
      "create-space-location"
    ) as HTMLSelectElement
    // Offers Personal, managed Organization, and writable nested Subspace,
    // while excluding mode="shared" and external-guest company Spaces.
    const optionValues = Array.from(locationSelect.options).map((o) => o.value)
    expect(optionValues).toContain("personal")
    expect(optionValues).toContain("company:company-1")
    expect(optionValues).toContain("parent:acme/ditto/subnet")
    expect(optionValues).not.toContain("parent:friend-space-1")
    expect(optionValues).not.toContain("parent:otherorg/guest-space")
    expect(optionValues).not.toContain("company:company-other")
    fireEvent.change(locationSelect, { target: { value: "company:company-1" } })
    flush()
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /Organization owners only/ })
    )

    fireEvent.change(locationSelect, {
      target: { value: "parent:acme/ditto/subnet" },
    })
    fireEvent.input(within(dialog).getByLabelText("Space description"), {
      target: { value: "Manage company C-Corp conversion" },
    })
    flush()

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Space" })
    )
    await Promise.resolve()
    flush()

    expect(mocks.createSpaceMutate).toHaveBeenCalledWith({
      name: "Legal",
      description: "Manage company C-Corp conversion",
      parent: "acme/ditto/subnet",
    })
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith(
      "acme/ditto/subnet/legal"
    )
  })

  it("hides company parent options while organization membership is still loading", async () => {
    setTestFlags({})
    mocks.companiesPending = true
    mocks.workspaces.mockReturnValue([personal, company, nested, readOnly])
    render(() => <WorkspaceStrip compact />)
    await openMenu()

    await selectMenuItem(
      within(switcher()).getByRole("button", {
        name: "New Space",
      })
    )

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    const locationSelect = within(dialog).getByTestId(
      "create-space-location"
    ) as HTMLSelectElement
    const optionValues = Array.from(locationSelect.options).map((o) => o.value)
    expect(optionValues).toContain("personal")
    expect(optionValues).not.toContain("parent:acme/ditto/subnet")
    expect(optionValues).not.toContain("parent:acme")
  })

  it("defers switching to the created Space until a surface leave guard allows it", async () => {
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    setTestFlags({})
    mocks.createSpaceMutate.mockResolvedValue({
      appID: "space-guarded",
      name: "Guarded",
    })
    const onNavigate = vi.fn()
    render(() => <WorkspaceStrip compact onNavigate={onNavigate} />)
    await openMenu()

    const newSpaceItem = within(switcher()).getByRole("button", {
      name: "New Space",
    })
    await selectMenuItem(newSpaceItem)

    const dialog = await screen.findByRole("dialog", { name: "New Space" })
    fireEvent.input(within(dialog).getByLabelText("New Space name"), {
      target: { value: "Guarded" },
    })
    flush()

    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Create Space" })
      )
      await Promise.resolve()
      flush()
      expect(mocks.createSpaceMutate).toHaveBeenCalledWith("Guarded")
      expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
      expect(onNavigate).not.toHaveBeenCalled()

      resolve(true)
      await pending
      await Promise.resolve()
      flush()
      expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("space-guarded")
      expect(onNavigate).toHaveBeenCalledOnce()
    } finally {
      unregister()
    }
  })

  // FB-114: point a member at the Space you are in.
  describe("Copy link to this Space", () => {
    beforeEach(() => {
      copy.text.mockReset().mockResolvedValue(true)
      copy.success.mockReset()
      copy.error.mockReset()
    })

    it("copies the active Space's ?graph= link", async () => {
      mocks.activeWorkspace.mockImplementation(() => nested)
      render(() => <WorkspaceStrip />)
      await openMenu()
      await selectMenuItem(
        within(switcher()).getByRole("button", {
          name: "Copy link to subnet",
        })
      )
      await Promise.resolve()
      flush()
      expect(copy.text).toHaveBeenCalledWith(
        `${window.location.origin}/?graph=acme%2Fditto%2Fsubnet`
      )
      // In the window: notifications wait until it has closed (DITTO-5049).
      expect(
        within(screen.getByTestId("space-switcher-card")).getByRole("status")
      ).toHaveTextContent(
        "Link copied. Only members of this Space can open it."
      )
      expect(copy.success).not.toHaveBeenCalled()
    })

    it("is not offered for Personal Space or a subscribed graph", async () => {
      const view = render(() => <WorkspaceStrip />)
      await openMenu()
      expect(screen.queryByTestId("copy-space-link")).not.toBeInTheDocument()
      view.unmount()

      mocks.activeWorkspace.mockImplementation(() => readOnly)
      render(() => <WorkspaceStrip />)
      await openMenu()
      expect(screen.queryByTestId("copy-space-link")).not.toBeInTheDocument()
    })
  })
})
