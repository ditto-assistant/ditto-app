import { flush } from "solid-js"
import { renderHook } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  useWorkspaceDirectory,
  workspaceLabel,
  workspaceScopeForGraph,
} from "./useWorkspaceDirectory"

const mocks = vi.hoisted(() => ({
  alias: "main",
  setAlias: vi.fn(),
  accessible: {
    get isSuccess() {
      return !this.isPending
    },
    isLoading: false,
    isPending: false,
    isFetching: false,
    error: null as Error | null,
    response: undefined as
      | { knowledgeGraphs: AccessibleKnowledgeGraph[] }
      | undefined,
    get data() {
      return this.response
    },
    refetch: vi.fn(),
  },
  companies: {
    isLoading: false,
    isPending: false,
    error: null as Error | null,
  },
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias,
  setActiveGraphAlias: mocks.setAlias,
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate.replace(/^@/, "") === requested.replace(/^@/, ""),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => mocks.accessible,
  // The directory lists what the query cache holds (DITTO-3065); here that is
  // the response the test set up.
  useCachedAccessibleKnowledgeGraphs: () => () =>
    mocks.accessible.response?.knowledgeGraphs ?? [],
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => mocks.companies,
}))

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

describe("workspace directory presentation helpers", () => {
  it("labels the real main graph the way prod does", () => {
    flush()
    expect(workspaceLabel(graph())).toBe("Personal Space")
  })

  it("uses real graph names and aliases without invented workspace data", () => {
    flush()
    expect(
      workspaceLabel(graph({ isMain: false, name: "Acme", alias: "acme" }))
    ).toBe("Acme")
    flush()
    expect(
      workspaceLabel(graph({ isMain: false, name: "", alias: "shared" }))
    ).toBe("shared")
  })

  it.each([false, true])(
    "preserves a custom Main Space name (company main=%s)",
    (isCompanyMain) => {
      flush()
      expect(
        workspaceLabel(
          graph({
            alias: "custom-space",
            isMain: false,
            isCompanyMain,
            mode: isCompanyMain ? "company" : "personal",
            name: "Main Space",
          })
        )
      ).toBe("Main Space")
    }
  )

  it("treats main memory as personal and every other graph as shared", () => {
    flush()
    expect(workspaceScopeForGraph(graph())).toBe("personal")
    // A company graph and a graph a friend shared are the same kind of thing:
    // memory you reach beyond your own main.
    flush()
    expect(workspaceScopeForGraph(graph({ isMain: false }))).toBe("shared")
    flush()
    expect(
      workspaceScopeForGraph(graph({ isMain: false, companyID: "company-1" }))
    ).toBe("shared")
  })
})

describe("useWorkspaceDirectory loading", () => {
  beforeEach(() => {
    mocks.alias = "main"
    mocks.setAlias.mockReset()
    mocks.accessible.isLoading = false
    mocks.accessible.isPending = false
    mocks.accessible.isFetching = false
    mocks.accessible.error = null
    mocks.accessible.response = undefined
    mocks.accessible.refetch.mockReset()
    mocks.companies.isLoading = false
    mocks.companies.isPending = false
    mocks.companies.error = null
  })

  afterEach(() => vi.restoreAllMocks())

  it.each(["pending", "failed"] as const)(
    "shows authoritative memories while unrelated companies are %s",
    (state) => {
      const main = graph()
      const company = graph({
        alias: "acme/engineering",
        isMain: false,
        companyID: "company-1",
        name: "Engineering",
      })
      mocks.accessible.response = { knowledgeGraphs: [main, company] }
      mocks.companies.isLoading = state === "pending"
      mocks.companies.isPending = state === "pending"
      mocks.companies.error =
        state === "failed" ? new Error("Companies unavailable") : null

      const { result } = renderHook(useWorkspaceDirectory)

      flush()
      expect(result.isPending()).toBe(false)
      flush()
      expect(result.workspaces()).toEqual([main, company])
      flush()
      expect(result.activeWorkspace()).toBe(main)
      flush()
      expect(result.sharedWorkspaces()).toEqual([company])
      flush()
      expect(result.error()).toBeNull()
    }
  )

  it.each([true, false])(
    "does not read unresolved graph data when pending with isLoading=%s",
    (isLoading) => {
      mocks.accessible.isLoading = isLoading
      mocks.accessible.isPending = true
      const readData = vi
        .spyOn(mocks.accessible, "data", "get")
        .mockImplementation(() => {
          throw new Error("Pending data would suspend the shell")
        })

      const { result } = renderHook(useWorkspaceDirectory)

      flush()
      expect(result.isPending()).toBe(true)
      flush()
      expect(result.workspaces()).toEqual([])
      flush()
      expect(result.activeWorkspace()).toBeUndefined()
      flush()
      expect(result.sharedWorkspaces()).toEqual([])
      flush()
      expect(readData).not.toHaveBeenCalled()
    }
  )

  it("retains the last accessible memories during background refetch failure", () => {
    const main = graph()
    mocks.accessible.response = { knowledgeGraphs: [main] }
    mocks.accessible.isFetching = true
    mocks.accessible.error = new Error("Background refresh failed")

    const { result } = renderHook(useWorkspaceDirectory)

    flush()
    expect(result.isPending()).toBe(false)
    flush()
    expect(result.isFetching()).toBe(true)
    flush()
    expect(result.workspaces()).toEqual([main])
    flush()
    expect(result.activeWorkspace()).toBe(main)
    flush()
    expect(result.error()).toBe(mocks.accessible.error)
  })

  it("exposes initial graph failures without inventing a Main memory row", () => {
    mocks.accessible.error = new Error("Memory discovery failed")

    const { result } = renderHook(useWorkspaceDirectory)

    flush()
    expect(result.isPending()).toBe(false)
    flush()
    expect(result.workspaces()).toEqual([])
    flush()
    expect(result.activeWorkspace()).toBeUndefined()
    flush()
    expect(result.error()).toBe(mocks.accessible.error)
  })

  it("retries the authoritative memory query", async () => {
    const response = { knowledgeGraphs: [graph()] }
    mocks.accessible.refetch.mockResolvedValue(response)
    const { result } = renderHook(useWorkspaceDirectory)

    await expect(result.refetch()).resolves.toBe(response)
    flush()
    expect(mocks.accessible.refetch).toHaveBeenCalledOnce()
  })
})
