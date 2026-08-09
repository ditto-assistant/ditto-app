import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import V2WorkspaceStrip from "./V2WorkspaceStrip"

const mocks = vi.hoisted(() => ({
  activeWorkspace: vi.fn(),
  error: vi.fn(),
  isPending: vi.fn(),
  lifeWorkspaces: vi.fn(),
  selectWorkspace: vi.fn(),
  workspaces: vi.fn(),
  workWorkspaces: vi.fn(),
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

describe("V2WorkspaceStrip", () => {
  const personal = graph()
  const company = graph({
    alias: "acme",
    kgID: "app_acme_user",
    isMain: false,
    companyID: "company-1",
    name: "Acme",
    owned: false,
  })

  beforeEach(() => {
    const [active, setActive] = createSignal(personal)
    mocks.activeWorkspace.mockImplementation(active)
    mocks.error.mockReturnValue(null)
    mocks.isPending.mockReturnValue(false)
    mocks.lifeWorkspaces.mockReturnValue([personal])
    mocks.workWorkspaces.mockReturnValue([company])
    mocks.workspaces.mockReturnValue([personal, company])
    mocks.selectWorkspace.mockImplementation(setActive)
  })

  it("switches through the real workspace selection interface", async () => {
    render(() => <V2WorkspaceStrip />)

    expect(screen.getByRole("button", { name: "Life" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(
      screen.queryByRole("button", { name: "Personal" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Acme" })
    ).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Work" }))

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(screen.getByRole("button", { name: "Work" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("renders no selector when only one workspace is available", () => {
    mocks.workWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal])
    render(() => <V2WorkspaceStrip />)

    expect(
      screen.queryByRole("region", { name: "Workspace context" })
    ).not.toBeInTheDocument()
  })

  it("shows only the compact workspace choices when one mode has options", () => {
    const projects = graph({
      alias: "projects",
      kgID: "app_projects_user",
      isMain: false,
      name: "Projects",
    })
    mocks.lifeWorkspaces.mockReturnValue([personal, projects])
    mocks.workWorkspaces.mockReturnValue([])
    mocks.workspaces.mockReturnValue([personal, projects])

    render(() => <V2WorkspaceStrip />)

    expect(
      screen.queryByRole("button", { name: "Life" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Work" })
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Life workspaces")).toHaveAttribute(
      "data-option-count",
      "2"
    )
    expect(screen.getByRole("button", { name: "Personal" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Projects" })).toBeVisible()
  })
})
