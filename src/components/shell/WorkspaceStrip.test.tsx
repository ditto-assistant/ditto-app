import { flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import WorkspaceStrip from "./WorkspaceStrip"

const mocks = vi.hoisted(() => ({
  activeWorkspace: vi.fn(),
  error: vi.fn(),
  isFetching: vi.fn(),
  isPending: vi.fn(),
  refetch: vi.fn(),
  selectWorkspace: vi.fn(),
  sharedWorkspaces: vi.fn(),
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

// Kobalte opens on pointer events, not a bare click.
const openMenu = () => {
  const trigger = screen.getByRole("button", { name: /^Memory:/ })
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(trigger)
  flush()
  vi.runAllTimers()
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
    document.body.innerHTML = ""
  })

  it("names the active memory on the trigger with prod's vocabulary", () => {
    render(() => <WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    // No Life/Work axis: switching happens in the dropdown, not a segmented pill.
    expect(
      screen.queryByRole("button", { name: "Life" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Work" })
    ).not.toBeInTheDocument()
  })

  it("groups personal and shared memories in the dropdown", () => {
    render(() => <WorkspaceStrip />)
    openMenu()

    // Scoped to the menu: "Personal Space" also names the active graph on the
    // trigger.
    const menu = within(screen.getByRole("menu"))
    expect(menu.getByText("Personal")).toBeVisible()
    expect(menu.getByText("Personal Space")).toBeVisible()
    // DITTO-1991: the subtitle says what the Space holds, not "memory".
    expect(menu.getByText("Your own agents, chats, and memories")).toBeVisible()
    // Shared memory keeps its company heading, the same hierarchy prod shows.
    expect(menu.getByText("Acme")).toBeVisible()
    expect(menu.getByText("Acme Ops")).toBeVisible()
    expect(menu.getByText("subnet")).toBeVisible()
    expect(menu.getByText("Inside ditto")).toBeVisible()
    expect(menu.getByText("Ada's notes")).toBeVisible()
    expect(menu.getByText("Read-only")).toBeVisible()

    // One radio set: exactly the current space is checked.
    expect(
      menu.getByRole("menuitemradio", { name: /Personal Space/ })
    ).toHaveAttribute("aria-checked", "true")
    expect(
      menu.getByRole("menuitemradio", { name: /Acme Ops/ })
    ).toHaveAttribute("aria-checked", "false")
    expect(menu.getAllByRole("menuitemradio")).toHaveLength(4)

    const iconFor = (label: string) =>
      menu
        .getByText(label)
        .closest('[role="menuitemradio"]')
        ?.querySelector("[data-v2-provided-icon]")

    expect(iconFor("Personal Space")).toHaveAttribute(
      "data-v2-provided-icon",
      "memory-dropdown-brain"
    )
    expect(iconFor("Acme Ops")).toHaveAttribute(
      "data-v2-provided-icon",
      "memory-dropdown-brain-chip"
    )
    expect(iconFor("Ada's notes")).toHaveAttribute(
      "data-v2-provided-icon",
      "memory-dropdown-brain-chip"
    )
    expect(iconFor("subnet")).toHaveAttribute(
      "data-v2-provided-icon",
      "memory-dropdown-brain-network"
    )
    expect(
      document.querySelectorAll('[data-v2-icon="memory-dropdown"]')
    ).toHaveLength(2)
    expect(
      document.querySelectorAll('[data-v2-icon="memory-dropdown-graph"]')
    ).toHaveLength(2)
    expect(
      document.querySelectorAll('[data-v2-icon="memory-dropdown-nested"]')
    ).toHaveLength(1)
    expect(document.querySelectorAll('[data-v2-icon="eye"]')).toHaveLength(0)
  })

  it("switches through the real workspace selection interface", () => {
    render(() => <WorkspaceStrip />)
    openMenu()

    const item = screen.getByText("Acme Ops")
    fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(item)
    flush()
    vi.runAllTimers()
    flush()

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(
      screen
        .getByRole("button", { name: /^Memory: Acme Ops/ })
        .querySelector('[data-v2-icon="memory-dropdown-graph"]')
    ).toHaveAttribute("data-v2-provided-icon", "memory-dropdown-brain-chip")
  })

  it("still renders when main memory is the only graph", () => {
    mocks.sharedWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal])
    render(() => <WorkspaceStrip />)

    // Hiding it would make a newly shared graph undiscoverable, and would leave
    // the shell without a name for the memory you are in.
    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
  })

  it("opens the dropdown with loading feedback while the directory loads", () => {
    mocks.isPending.mockReturnValue(true)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Memory: Loading memory/ })
    ).toBeVisible()
    openMenu()
    expect(
      within(screen.getByRole("menu")).getByRole("status")
    ).toHaveTextContent("Loading memories")
  })

  it("keeps the open menu and trigger mounted as pending memories arrive", () => {
    const [pending, setPending] = createSignal(true)
    const [rows, setRows] = createSignal<AccessibleKnowledgeGraph[]>([])
    mocks.isPending.mockImplementation(pending)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockImplementation(rows)
    render(() => <WorkspaceStrip compact />)

    const trigger = screen.getByRole("button", { name: /^Memory:/ })
    openMenu()
    const menu = screen.getByRole("menu")
    expect(within(menu).getByRole("status")).toHaveTextContent(
      "Loading memories"
    )
    setRows([personal, company])
    flush()
    setPending(false)
    flush()
    // The open menu hides its trigger from the accessibility tree.
    expect(document.querySelector(".workspace-trigger")).toBe(trigger)
    expect(screen.getByRole("menu")).toBe(menu)
    expect(within(menu).getByText("Acme Ops")).toBeVisible()
    expect(within(menu).queryByRole("status")).toBeNull()
  })

  it("shows failed memories with a working retry and no invented choices", () => {
    const [fetching, setFetching] = createSignal(false)
    mocks.isFetching.mockImplementation(fetching)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    mocks.error.mockReturnValue(new Error("request failed"))
    mocks.refetch.mockImplementation(() => setFetching(true))
    render(() => <WorkspaceStrip />)
    openMenu()
    const menu = within(screen.getByRole("menu"))
    expect(menu.getByRole("status")).toHaveTextContent("Couldn’t load memories")
    expect(document.querySelectorAll(".workspace-menu-item")).toHaveLength(0)
    fireEvent.click(menu.getByRole("menuitem", { name: "Retry" }))
    flush()
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
    expect(menu.getByRole("menuitem", { name: "Retrying…" })).toBeDisabled()
  })

  it("distinguishes a successful empty response from loading", () => {
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <WorkspaceStrip />)
    openMenu()
    expect(
      within(screen.getByRole("menu")).getByRole("status")
    ).toHaveTextContent("No memories available")
    expect(screen.queryByRole("menuitem", { name: "Retry" })).toBeNull()
  })

  it("retains available choices during a failed background refresh", () => {
    mocks.error.mockReturnValue(new Error("refresh failed"))
    mocks.isFetching.mockReturnValue(true)
    render(() => <WorkspaceStrip />)
    openMenu()
    const menu = within(screen.getByRole("menu"))
    expect(menu.getByText("Acme Ops")).toBeVisible()
    expect(menu.queryByRole("status")).toBeNull()
  })

  it("keeps a memory row mounted when fresh directory objects arrive", () => {
    const [rows, setRows] = createSignal([personal, company])
    mocks.workspaces.mockImplementation(rows)
    render(() => <WorkspaceStrip />)
    openMenu()
    const row = screen.getByText("Acme Ops").closest(".workspace-menu-item")
    setRows([{ ...personal }, { ...company, name: "Acme Research" }])
    flush()
    expect(
      screen.getByText("Acme Research").closest(".workspace-menu-item")
    ).toBe(row)
  })

  it("returns focus to the stable trigger before Retry replaces its button", () => {
    const [pending, setPending] = createSignal(false)
    mocks.workspaces.mockReturnValue([])
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.isPending.mockImplementation(pending)
    mocks.error.mockReturnValue(new Error("request failed"))
    mocks.refetch.mockImplementation(() => setPending(true))
    render(() => <WorkspaceStrip />)
    const trigger = screen.getByRole("button", { name: /^Memory:/ })
    openMenu()
    const retry = screen.getByRole("menuitem", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry)
    flush()
    expect(screen.queryByRole("menuitem", { name: "Retry" })).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it("keeps the shared memory dropdown available in the compact rail", () => {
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

  it("keeps the full memory name on the folded rail's icon-only trigger", () => {
    const { container } = render(() => (
      <WorkspaceStrip compact iconOnly placement="right-start" />
    ))

    expect(
      screen.getByRole("button", { name: /^Memory: Personal Space/ })
    ).toBeVisible()
    expect(
      container.querySelector(".workspace-context.is-icon-only")
    ).toBeTruthy()
    expect(container.querySelector(".workspace-trigger-label")).toBeNull()
    expect(container.querySelector(".workspace-trigger-caret")).toBeNull()
  })
})
