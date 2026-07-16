import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { groupGraphSwitcherGraphs } from "./graphSwitcherGraphs"

const main: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "user_memories_owner",
  isMain: true,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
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
      ["Your workspaces", ["personal"]],
      ["Omni Aura", ["transferred-owner-namespace", "company-main"]],
      ["Subscribed", ["minos"]],
    ])
  })
})
