import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { workspaceLabel, workspaceScopeForGraph } from "./useWorkspaceDirectory"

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
    expect(workspaceLabel(graph())).toBe("Main Memory")
  })

  it("uses real graph names and aliases without invented workspace data", () => {
    expect(
      workspaceLabel(graph({ isMain: false, name: "Acme", alias: "acme" }))
    ).toBe("Acme")
    expect(
      workspaceLabel(graph({ isMain: false, name: "", alias: "shared" }))
    ).toBe("shared")
  })

  it.each([false, true])(
    "preserves a custom Main Space name (company main=%s)",
    (isCompanyMain) => {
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
    expect(workspaceScopeForGraph(graph())).toBe("personal")
    // A company graph and a graph a friend shared are the same kind of thing:
    // memory you reach beyond your own main.
    expect(workspaceScopeForGraph(graph({ isMain: false }))).toBe("shared")
    expect(
      workspaceScopeForGraph(graph({ isMain: false, companyID: "company-1" }))
    ).toBe("shared")
  })
})
