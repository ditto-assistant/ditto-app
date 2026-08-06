import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { workspaceLabel, workspaceModeForGraph } from "./useWorkspaceDirectory"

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
  it("labels the real main graph as Personal", () => {
    expect(workspaceLabel(graph())).toBe("Personal")
  })

  it("uses real graph names and aliases without invented workspace data", () => {
    expect(
      workspaceLabel(graph({ isMain: false, name: "Acme", alias: "acme" }))
    ).toBe("Acme")
    expect(
      workspaceLabel(graph({ isMain: false, name: "", alias: "shared" }))
    ).toBe("shared")
  })

  it("derives Work only from company ownership", () => {
    expect(workspaceModeForGraph(graph())).toBe("life")
    expect(workspaceModeForGraph(graph({ companyID: "company-1" }))).toBe(
      "work"
    )
  })
})
