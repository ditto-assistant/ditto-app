import { describe, expect, it } from "vitest"
import type { GraphShare } from "@/api/appStore"
import {
  accessibleGraphToApp,
  applyOptimisticCompanyShare,
  canManageAccessibleGraph,
  guestShareDisplayName,
  guestShareInput,
  isProvisionedAppGraph,
} from "./knowledgeGraphsAccess"

const accessibleGraph = (over = {}) => ({
  alias: "app-graph",
  kgID: "app_app-graph_user",
  isMain: false,
  isCompanyMain: false,
  appID: "app-graph",
  graphSlug: "app-graph",
  mode: "shared" as const,
  role: "editor" as const,
  canRead: true,
  canWrite: true,
  name: "App graph",
  owned: false,
  ...over,
})

describe("app graph classification", () => {
  it("excludes company groups shared with a guest", () => {
    expect(isProvisionedAppGraph(accessibleGraph())).toBe(true)
    expect(
      isProvisionedAppGraph(accessibleGraph({ companyID: "company-id" }))
    ).toBe(false)
  })
})

describe("accessible company graph adaptation", () => {
  it("uses the explicit picker identity without another company-graphs request", () => {
    expect(
      accessibleGraphToApp(
        accessibleGraph({
          alias: "omniaura/address-path",
          appID: "ditto-30c005",
          graphSlug: "ditto",
          name: "ditto",
          companyID: "company-id",
          mode: "company",
        })
      )
    ).toMatchObject({
      appID: "ditto-30c005",
      name: "ditto",
      slug: "ditto",
      kind: "graph",
    })
  })

  it.each([
    ["owner", true],
    ["admin", true],
    ["member", false],
    ["editor", false],
    ["viewer", false],
  ])("allows only owning-company managers (%s)", (role, expected) => {
    const graph = accessibleGraph({
      mode: "company",
      role: "owner",
      companyID: "co-1",
    })
    expect(canManageAccessibleGraph(graph, [{ id: "co-1", role }])).toBe(
      expected
    )
  })

  it("does not treat an external company share as ownership", () => {
    const graph = accessibleGraph({
      mode: "company",
      role: "admin",
      companyID: "owning-company",
    })
    expect(
      canManageAccessibleGraph(graph, [
        { id: "recipient-company", role: "admin" },
      ])
    ).toBe(false)
  })

  it("uses explicit personal ownership without alias or kg-id matching", () => {
    expect(
      canManageAccessibleGraph(
        accessibleGraph({ mode: "personal", role: "owner" }),
        []
      )
    ).toBe(true)
    expect(
      canManageAccessibleGraph(
        accessibleGraph({ mode: "shared", role: "editor" }),
        []
      )
    ).toBe(false)
  })
})

describe("guest sharing", () => {
  it("accepts a registered username or exact email", () => {
    expect(guestShareInput(" @maya ")).toEqual({ userUsername: "maya" })
    expect(guestShareInput("Maya@Example.com")).toEqual({
      userEmail: "maya@example.com",
    })
  })

  it("prefers the guest's name, then handle, then email", () => {
    expect(
      guestShareDisplayName(
        share({ subjectName: "Maya Rivera", subjectUsername: "maya" })
      )
    ).toBe("Maya Rivera")
    expect(guestShareDisplayName(share({ subjectUsername: "maya" }))).toBe(
      "@maya"
    )
    expect(
      guestShareDisplayName(share({ subjectEmail: "maya@example.com" }))
    ).toBe("maya@example.com")
  })
})

const share = (over: Partial<GraphShare> = {}): GraphShare => ({
  id: "share-1",
  subjectType: "company",
  subjectId: "co-1",
  role: "viewer",
  ...over,
})

describe("applyOptimisticCompanyShare", () => {
  it("upserts a new company share with a temp id", () => {
    const next = applyOptimisticCompanyShare([], "co-1", "editor", "tmp")
    expect(next).toEqual([
      { id: "tmp", subjectType: "company", subjectId: "co-1", role: "editor" },
    ])
  })

  it("updates an existing company share role, preserving its id", () => {
    const next = applyOptimisticCompanyShare(
      [share({ id: "real-id", role: "viewer" })],
      "co-1",
      "admin",
      "tmp"
    )
    expect(next).toEqual([
      {
        id: "real-id",
        subjectType: "company",
        subjectId: "co-1",
        role: "admin",
      },
    ])
  })

  it("removes the company share for role 'none'", () => {
    const next = applyOptimisticCompanyShare(
      [share({ id: "real-id" })],
      "co-1",
      "none",
      "tmp"
    )
    expect(next).toEqual([])
  })

  it("leaves other subjects untouched", () => {
    const other = share({ id: "s2", subjectType: "user", subjectId: "u9" })
    const next = applyOptimisticCompanyShare(
      [other, share({ id: "s1" })],
      "co-1",
      "none",
      "tmp"
    )
    expect(next).toEqual([other])
  })
})
