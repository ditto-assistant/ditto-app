import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company } from "@/api/companies"
import { withCompanyMainGraphs } from "./graphSwitcherGraphs"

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
      [main, { ...existing, alias: "omniaura" }]
    )
  })

  it("recovers viewer company graphs as read-only", () => {
    const recovered = withCompanyMainGraphs([main], [company("viewer")])[1]
    expect(recovered.canRead).toBe(true)
    expect(recovered.canWrite).toBe(false)
  })
})
