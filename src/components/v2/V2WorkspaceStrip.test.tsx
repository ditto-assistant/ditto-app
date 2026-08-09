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
  const trigger = screen.getByRole("button", { name: /^Memory:/ })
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
    mocks.sharedWorkspaces.mockReturnValue([company, readOnly])
    mocks.workspaces.mockReturnValue([personal, company, readOnly])
    mocks.selectWorkspace.mockImplementation(setActive)
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("names the active memory on the trigger with prod's vocabulary", () => {
    render(() => <V2WorkspaceStrip />)

    expect(
      screen.getByRole("button", { name: /^Memory: Main memory/ })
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

    // Scoped to the menu: "Main memory" also names the active graph on the
    // trigger.
    const menu = within(screen.getByRole("menu"))
    expect(menu.getByText("Personal")).toBeVisible()
    expect(menu.getByText("Main memory")).toBeVisible()
    // Shared memory keeps its company heading, the same hierarchy prod shows.
    expect(menu.getByText("Acme")).toBeVisible()
    expect(menu.getByText("Acme Ops")).toBeVisible()
    expect(menu.getByText("Ada's notes")).toBeVisible()
    expect(menu.getByText("Read-only")).toBeVisible()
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
  })

  it("still renders when main memory is the only graph", () => {
    mocks.sharedWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal])
    render(() => <V2WorkspaceStrip />)

    // Hiding it would make a newly shared graph undiscoverable, and would leave
    // the shell without a name for the memory you are in.
    expect(
      screen.getByRole("button", { name: /^Memory: Main memory/ })
    ).toBeVisible()
  })

  it("shows a skeleton instead of a wrong name while the directory loads", () => {
    mocks.isPending.mockReturnValue(true)
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    const { container } = render(() => <V2WorkspaceStrip />)

    expect(container.querySelector(".v2-workspace-skeleton")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Memory:/ })).toBeNull()
  })

  it("keeps long workspace names available through the contained dropdown", () => {
    const longName = "Snipolas Creations workspace"
    const longWorkspace = graph({
      alias: "snipolas",
      kgID: "app_snipolas_user",
      isMain: false,
      companyID: "company-1",
      name: longName,
      owned: false,
    })
    const secondWorkspace = graph({
      alias: "feedback-triager",
      kgID: "app_feedback_triager_user",
      isMain: false,
      companyID: "company-1",
      name: "feedback-triager",
      owned: false,
    })
    mocks.workspaces.mockReturnValue([
      personal,
      company,
      longWorkspace,
      secondWorkspace,
    ])

    render(() => <V2WorkspaceStrip />)
    openMenu()

    expect(screen.getByRole("menu")).toHaveTextContent(longName)
    expect(screen.getByRole("menu")).toHaveTextContent("feedback-triager")
  })
})
