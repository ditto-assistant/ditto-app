import { describe, expect, it } from "vitest"
import type { AppResponse, CompanyGraph, GraphShare } from "@/api/appStore"
import {
  applyOptimisticCompanyShare,
  guestShareDisplayName,
  guestShareInput,
  isProvisionedAppGraph,
  type ManageableCompany,
  managedCompanyIdForKg,
  matchManagedCompanyGraph,
  matchManagedGraph,
} from "./knowledgeGraphsAccess"

const accessibleGraph = (over = {}) => ({
  alias: "app-graph",
  kgID: "app_app-graph_user",
  isMain: false,
  appID: "app-graph",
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

const graph = (over: Partial<AppResponse> = {}): AppResponse => ({
  appID: "abc123",
  name: "Graph",
  slug: "",
  enabled: true,
  archived: false,
  kind: "graph",
  parentAppID: "",
  createdAt: "",
  ...over,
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

const company = (over: Partial<ManageableCompany> = {}): ManageableCompany => ({
  id: "co-1",
  role: "owner",
  mainKgID: "app_main-graph_uidPeyton",
  ...over,
})

const companyGraph = (over: Partial<CompanyGraph> = {}): CompanyGraph => ({
  appID: "main-graph",
  kgID: "app_main-graph_uidPeyton",
  name: "Omni Aura graph",
  kind: "graph",
  role: "owner",
  isMain: true,
  ...over,
})

const share = (over: Partial<GraphShare> = {}): GraphShare => ({
  id: "share-1",
  subjectType: "company",
  subjectId: "co-1",
  role: "viewer",
  ...over,
})

describe("matchManagedGraph", () => {
  it("returns null for main / empty alias", () => {
    expect(matchManagedGraph([graph()], "", "", "u1")).toBeNull()
    expect(matchManagedGraph([graph()], "main", "", "u1")).toBeNull()
  })

  it("matches a dedicated graph by slug", () => {
    const g = graph({ appID: "eng-1", slug: "engineering" })
    expect(matchManagedGraph([g], "engineering", "", "u1")).toBe(g)
  })

  it("matches a company graph by its graph-segment alias", () => {
    const g = graph({ appID: "eng-1", slug: "engineering" })
    expect(matchManagedGraph([g], "omniaura/engineering", "", "u1")).toBe(g)
  })

  it("matches the COMPANY MAIN graph by kg_id when the alias is the company handle", () => {
    // The active alias is the company handle "omniaura" (not the graph's slug),
    // so slug matching misses. kg_id app_<appID>_<uid> keys on the caller.
    const g = graph({ appID: "main-graph", slug: "omni-aura-graph" })
    const kg = "app_main-graph_uidPeyton"
    expect(matchManagedGraph([g], "omniaura", kg, "uidPeyton")).toBe(g)
  })

  it("does NOT match a true foreign graph (kg_id keyed on another owner)", () => {
    const g = graph({ appID: "main-graph", slug: "omni-aura-graph" })
    // Active graph belongs to a different owner uid → not the caller's.
    const kg = "app_main-graph_someoneElse"
    expect(matchManagedGraph([g], "omniaura", kg, "uidPeyton")).toBeNull()
  })

  it("does not kg-match when uid or kgID is missing", () => {
    const g = graph({ appID: "main-graph", slug: "omni-aura-graph" })
    expect(matchManagedGraph([g], "omniaura", "", "uidPeyton")).toBeNull()
    expect(
      matchManagedGraph([g], "omniaura", "app_main-graph_uidPeyton", undefined)
    ).toBeNull()
  })
})

describe("managedCompanyIdForKg", () => {
  const kg = "app_main-graph_uidPeyton"

  it("returns the company id when the caller owns/admins the company", () => {
    expect(managedCompanyIdForKg([company({ role: "owner" })], kg)).toBe("co-1")
    expect(managedCompanyIdForKg([company({ role: "admin" })], kg)).toBe("co-1")
  })

  it("returns '' for a viewer/editor (not a manager)", () => {
    expect(managedCompanyIdForKg([company({ role: "viewer" })], kg)).toBe("")
    expect(managedCompanyIdForKg([company({ role: "editor" })], kg)).toBe("")
    expect(managedCompanyIdForKg([company({ role: "member" })], kg)).toBe("")
  })

  it("returns '' when no company's main graph is the active kg", () => {
    expect(managedCompanyIdForKg([company()], "app_other_uid")).toBe("")
    expect(managedCompanyIdForKg([], kg)).toBe("")
  })

  it("never matches on an empty kg (unprovisioned company main graph)", () => {
    expect(managedCompanyIdForKg([company({ mainKgID: "" })], "")).toBe("")
  })
})

describe("matchManagedCompanyGraph", () => {
  const kg = "app_main-graph_uidPeyton"

  it("resolves a company MAIN graph the caller owns to a configurable app", () => {
    const app = matchManagedCompanyGraph(
      [company({ role: "owner" })],
      [companyGraph()],
      kg
    )
    expect(app).not.toBeNull()
    expect(app?.appID).toBe("main-graph")
    expect(app?.name).toBe("Omni Aura graph")
  })

  it("treats a VIEWER-only company graph as foreign (null)", () => {
    expect(
      matchManagedCompanyGraph(
        [company({ role: "viewer" })],
        [companyGraph()],
        kg
      )
    ).toBeNull()
  })

  it("treats a read-only subscription (not a company graph) as foreign (null)", () => {
    // A subscribed graph is in no company the caller manages.
    expect(
      matchManagedCompanyGraph([], [], "app_someones-graph_otherUid")
    ).toBeNull()
  })

  it("returns null while the company-graphs fetch is still empty (loading)", () => {
    // Caller manages the company, but appID hasn't loaded yet → let the caller
    // show a loader rather than resolve to a graphless card.
    expect(
      matchManagedCompanyGraph([company({ role: "owner" })], [], kg)
    ).toBeNull()
  })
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
