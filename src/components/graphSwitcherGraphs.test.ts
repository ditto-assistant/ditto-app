import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company } from "@/api/companies"
import {
  groupGraphSwitcherGraphs,
  withCompanyMainGraphs,
} from "./graphSwitcherGraphs"

const main: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "user_memories_owner",
  isMain: true,
  appID: "",
  canRead: true,
  canWrite: true,
  name: "",
  owned: false,
}

const company = (role: string): Company => ({
  id: "company-id",
  slug: "omniaura",
  name: "Omni Aura",
  description: "",
  createdAt: "",
  kind: "company",
  mainKgID: "app_omniaura-b6ea13_owner",
  role,
})

describe("withCompanyMainGraphs", () => {
  it("recovers a missing writable company main graph", () => {
    expect(withCompanyMainGraphs([main], [company("owner")])).toEqual([
      main,
      {
        alias: "omniaura",
        kgID: "app_omniaura-b6ea13_owner",
        isMain: false,
        appID: "",
        canRead: true,
        canWrite: true,
        name: "Omni Aura",
        owned: false,
        companyID: "company-id",
        companySlug: "omniaura",
        companyName: "Omni Aura",
      },
    ])
  })

  it("updates a cached company graph alias without duplicating it", () => {
    const existing = {
      ...main,
      alias: "old-handle",
      kgID: "app_omniaura-b6ea13_owner",
      isMain: false,
      name: "Omni Aura graph",
      owned: false,
    }
    expect(withCompanyMainGraphs([main, existing], [company("owner")])).toEqual(
      [
        main,
        {
          ...existing,
          alias: "omniaura",
          companyID: "company-id",
          companySlug: "omniaura",
          companyName: "Omni Aura",
        },
      ]
    )
  })

  it("recovers viewer company graphs as read-only", () => {
    const recovered = withCompanyMainGraphs([main], [company("viewer")])[1]
    expect(recovered.canRead).toBe(true)
    expect(recovered.canWrite).toBe(false)
  })
})

describe("groupGraphSwitcherGraphs", () => {
  it("groups native and transferred company graphs together", () => {
    const personal = {
      ...main,
      alias: "personal",
      kgID: "personal",
      isMain: false,
      owned: true,
    }
    const companyMain = {
      ...main,
      alias: "omniaura",
      kgID: "company-main",
      isMain: false,
      owned: false,
      companyID: "company-id",
      companySlug: "omniaura",
      companyName: "Omni Aura",
      canWrite: false,
    }
    const transferred = {
      ...companyMain,
      alias: "omniaura/feedback-triager",
      kgID: "transferred-owner-namespace",
      name: "feedback-triager",
      canWrite: true,
    }
    const subscribed = {
      ...main,
      alias: "@minos",
      kgID: "minos",
      isMain: false,
      owned: false,
      canWrite: false,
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
