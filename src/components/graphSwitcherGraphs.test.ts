import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  companyGraphDepth,
  companyGraphParentPath,
  groupGraphSwitcherGraphs,
} from "./graphSwitcherGraphs"

const main: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "user_memories_owner",
  isMain: true,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  graphPath: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "",
  owned: false,
}

describe("groupGraphSwitcherGraphs", () => {
  it("groups native and transferred company graphs together", () => {
    const personal = {
      ...main,
      alias: "personal",
      kgID: "personal",
      isMain: false,
      owned: true,
      mode: "personal" as const,
      role: "owner" as const,
    }
    const companyMain = {
      ...main,
      alias: "omniaura",
      kgID: "company-main",
      isMain: false,
      isCompanyMain: true,
      graphSlug: "root",
      owned: false,
      companyID: "company-id",
      companySlug: "omniaura",
      companyName: "Omni Aura",
      mode: "company" as const,
      role: "viewer" as const,
      canWrite: false,
    }
    const transferred = {
      ...companyMain,
      alias: "omniaura/feedback-triager",
      kgID: "transferred-owner-namespace",
      name: "feedback-triager",
      isCompanyMain: false,
      graphSlug: "feedback-triager",
      graphPath: "feedback-triager",
      canWrite: true,
      role: "editor" as const,
    }
    const subscribed = {
      ...main,
      alias: "@minos",
      kgID: "minos",
      isMain: false,
      owned: false,
      canWrite: false,
      mode: "shared" as const,
      role: "viewer" as const,
    }

    const groups = groupGraphSwitcherGraphs([
      main,
      personal,
      transferred,
      companyMain,
      subscribed,
    ])
    expect(
      groups.map((group) => [group.label, group.items.map((g) => g.kgID)])
    ).toEqual([
      ["", [main.kgID]],
      ["Your Spaces", ["personal"]],
      ["Omni Aura", ["company-main", "transferred-owner-namespace"]],
      ["Subscribed", ["minos"]],
    ])
  })

  it("orders nested company Spaces as a tree and exposes their depth", () => {
    const companyGraph = (path: string): AccessibleKnowledgeGraph => ({
      ...main,
      alias: `omniaura/${path}`,
      kgID: path,
      isMain: false,
      companyID: "company-id",
      companySlug: "omniaura",
      companyName: "Omni Aura",
      graphSlug: path.split("/").at(-1) ?? "",
      graphPath: path,
      mode: "company",
      role: "owner",
      canWrite: true,
    })
    const subnet = companyGraph("ditto/subnet")
    const groups = groupGraphSwitcherGraphs([
      subnet,
      companyGraph("feedback-triager"),
      companyGraph("ditto"),
    ])

    expect(groups[0].items.map((graph) => graph.graphPath)).toEqual([
      "ditto",
      "ditto/subnet",
      "feedback-triager",
    ])
    expect(companyGraphDepth(subnet)).toBe(1)
    expect(companyGraphParentPath(subnet)).toBe("ditto")
  })

  it("derives hierarchy from the canonical alias during a rolling deploy", () => {
    const legacy = {
      ...main,
      alias: "omniaura/ditto/subnet",
      kgID: "subnet",
      isMain: false,
      companyID: "company-id",
      companySlug: "omniaura",
      graphSlug: "subnet",
      graphPath: "",
      mode: "company" as const,
      role: "owner" as const,
    }

    expect(companyGraphDepth(legacy)).toBe(1)
    expect(companyGraphParentPath(legacy)).toBe("ditto")
  })
})
