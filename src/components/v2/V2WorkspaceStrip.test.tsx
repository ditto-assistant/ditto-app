import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import V2WorkspaceStrip from "./V2WorkspaceStrip"

const mocks = vi.hoisted(() => ({
  activeWorkspace: vi.fn(),
  error: vi.fn(),
  isPending: vi.fn(),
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
  const trigger = screen.getByRole("button", { name: /^Space:/ })
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  fireEvent.click(trigger)
  vi.runAllTimers()
}

describe("V2WorkspaceStrip", () => {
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
    mocks.isPending.mockReturnValue(false)
    mocks.sharedWorkspaces.mockReturnValue([company, nested, readOnly])
    mocks.workspaces.mockReturnValue([personal, company, nested, readOnly])
    mocks.selectWorkspace.mockImplementation(setActive)
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("names the active Space on the trigger with prod's vocabulary", () => {
    render(() => <V2WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Space: Main Memory/ })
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
    render(() => <V2WorkspaceStrip />)
    openMenu()

    // Scoped to the menu: "Main Memory" also names the active graph on the
    // trigger.
    const menu = within(screen.getByRole("menu"))
    expect(menu.getByText("Personal")).toBeVisible()
    expect(menu.getByText("Main Memory")).toBeVisible()
    // Shared memory keeps its company heading, the same hierarchy prod shows.
    expect(menu.getByText("Acme")).toBeVisible()
    expect(menu.getByText("Acme Ops")).toBeVisible()
    expect(menu.getByText("subnet")).toBeVisible()
    expect(menu.getByText("Inside ditto")).toBeVisible()
    expect(menu.getByText("Ada's notes")).toBeVisible()
    expect(menu.getByText("Read-only")).toBeVisible()

    const iconFor = (label: string) =>
      menu
        .getByText(label)
        .closest('[role="menuitem"]')
        ?.querySelector("[data-v2-provided-icon]")

    expect(iconFor("Main Memory")).toHaveAttribute(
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
    render(() => <V2WorkspaceStrip />)
    openMenu()

    const item = screen.getByText("Acme Ops")
    fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    fireEvent.click(item)
    vi.runAllTimers()

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(
      screen
        .getByRole("button", { name: /^Space: Acme Ops/ })
        .querySelector('[data-v2-icon="memory-dropdown-graph"]')
    ).toHaveAttribute("data-v2-provided-icon", "memory-dropdown-brain-chip")
  })

  it("still renders when Main Memory is the only graph", () => {
    mocks.sharedWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal])
    render(() => <V2WorkspaceStrip />)

    // Hiding it would make a newly shared graph undiscoverable, and would leave
    // the shell without a name for the memory you are in.
    expect(
      screen.getByRole("button", { name: /^Space: Main Memory/ })
    ).toBeVisible()
  })

  it.each([false, true])(
    "keeps a custom Main Space name distinct from Main Memory (company main=%s)",
    (isCompanyMain) => {
      const custom = graph({
        alias: "custom-space",
        kgID: "app_custom_owner",
        isMain: false,
        isCompanyMain,
        mode: isCompanyMain ? "company" : "personal",
        companyID: isCompanyMain ? "company-1" : undefined,
        companyName: isCompanyMain ? "Acme" : undefined,
        name: "Main Space",
      })
      mocks.activeWorkspace.mockReturnValue(custom)
      mocks.workspaces.mockReturnValue([personal, custom])
      mocks.sharedWorkspaces.mockReturnValue([custom])
      render(() => <V2WorkspaceStrip />)

      expect(
        screen.getByRole("button", { name: /^Space: Main Space/ })
      ).toBeVisible()
      openMenu()
      const menu = within(screen.getByRole("menu"))
      expect(menu.getByText("Main Memory")).toBeVisible()
      expect(menu.getByText("Main Space")).toBeVisible()
    }
  )

  it("uses Main Memory as the settled default label without an active row", () => {
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <V2WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Space: Main Memory/ })
    ).toBeVisible()
  })

  it("shows a skeleton instead of a wrong name while the directory loads", () => {
    mocks.isPending.mockReturnValue(true)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    const { container } = render(() => <V2WorkspaceStrip />)

    expect(container.querySelector(".v2-workspace-skeleton")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Space:/ })).toBeNull()
  })

  it("keeps the pending header selector within the compact header row", () => {
    mocks.isPending.mockReturnValue(true)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    const { container } = render(() => (
      <V2WorkspaceStrip compact presentation="header-drawer" />
    ))

    expect(
      container.querySelector(".v2-header-workspace-skeleton")
    ).toBeTruthy()
    expect(container.querySelector(".v2-workspace-skeleton")).toBeNull()
  })

  it("keeps the shared Space dropdown available in the compact rail", () => {
    const { container } = render(() => <V2WorkspaceStrip compact />)

    expect(
      container.querySelector(".v2-workspace-context.is-compact")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /^Space: Main Memory/ })
    ).toBeVisible()
    expect(
      container.querySelector(
        '.v2-workspace-trigger [data-v2-icon="memory-dropdown"]'
      )
    ).toHaveAttribute("data-v2-provided-icon", "memory-dropdown-brain")
  })

  it("keeps the full Space name on an icon-only header trigger", () => {
    const { container } = render(() => (
      <V2WorkspaceStrip compact iconOnly presentation="header-drawer" />
    ))

    expect(
      screen.getByRole("button", { name: /^Space: Main Memory/ })
    ).toBeVisible()
    expect(
      container.querySelector(".v2-workspace-context.is-icon-only")
    ).toBeTruthy()
    expect(container.querySelector(".v2-workspace-trigger-label")).toBeNull()
    expect(container.querySelector(".v2-workspace-trigger-caret")).toBeNull()
  })

  it("opens the desktop memories inside the attached header drawer", async () => {
    const [drawerOpen, setDrawerOpen] = createSignal(false)
    render(() => (
      <V2WorkspaceStrip
        compact
        presentation="header-drawer"
        drawerOpen={drawerOpen()}
        onDrawerOpenChange={setDrawerOpen}
      />
    ))

    const trigger = screen.getByRole("button", { name: /^Space: Main Memory/ })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(document.querySelector(".v2-workspace-menu")).toBeNull()

    const currentItem = document.querySelector<HTMLButtonElement>(
      '.v2-header-memory-drawer [role="menuitemradio"][aria-checked="true"]'
    )!
    const currentItemFocus = vi.spyOn(currentItem, "focus")
    await fireEvent.click(trigger)

    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(currentItemFocus).toHaveBeenCalledWith({ preventScroll: true })
    const drawer = screen.getByRole("menu", { name: "Choose Space" })
    expect(drawer).toHaveAttribute("data-active", "true")
    expect(
      within(drawer).getByRole("menuitemradio", { name: /Main Memory/ })
    ).toHaveAttribute("aria-checked", "true")

    await fireEvent.click(
      within(drawer).getByRole("menuitemradio", { name: /Acme Ops/ })
    )

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(drawer).toHaveAttribute("aria-hidden", "true")
  })

  it("closes the attached header drawer with Escape and restores the trigger", async () => {
    const [drawerOpen, setDrawerOpen] = createSignal(false)
    render(() => (
      <V2WorkspaceStrip
        presentation="header-drawer"
        drawerOpen={drawerOpen()}
        onDrawerOpenChange={setDrawerOpen}
      />
    ))

    const trigger = screen.getByRole("button", { name: /^Space: Main Memory/ })
    await fireEvent.click(trigger)
    const triggerFocus = vi.spyOn(trigger, "focus")
    fireEvent.keyDown(document, { key: "Escape" })

    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
    expect(triggerFocus).toHaveBeenCalledWith({ preventScroll: true })
  })
})
