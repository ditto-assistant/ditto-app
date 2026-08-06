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

    expect(screen.getByRole("button", { name: "Personal" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Work" }))

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(company)
    expect(screen.getByRole("button", { name: "Acme" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("disables Work when no real company workspace exists", () => {
    mocks.workWorkspaces.mockReturnValue([])
    render(() => <V2WorkspaceStrip />)

    expect(screen.getByRole("button", { name: "Work" })).toBeDisabled()
  })
})
