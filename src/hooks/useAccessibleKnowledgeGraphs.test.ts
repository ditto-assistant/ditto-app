import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS,
  accessibleGraphAccessRefetchInterval,
  findKnowledgeGraphByAlias,
  findKnowledgeGraphByStorageKgID,
  selectedKgWritable,
} from "@/hooks/useAccessibleKnowledgeGraphs"

const graph = (alias: string, canWrite: boolean): AccessibleKnowledgeGraph => ({
  alias,
  kgID: `user_memories_${alias.replace(/^@/, "")}`,
  isMain: false,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: canWrite ? "personal" : "shared",
  role: canWrite ? "owner" : "viewer",
  canRead: true,
  canWrite,
  name: alias,
  owned: canWrite,
})

const companyGraph = (
  alias: string,
  canWrite: boolean
): AccessibleKnowledgeGraph => ({
  ...graph(alias, canWrite),
  companyID: "company-1",
  owned: true,
  role: canWrite ? "editor" : "viewer",
})

describe("findKnowledgeGraphByStorageKgID", () => {
  it("maps only a listed graph's storage KG ID back to its alias", () => {
    const ditto = {
      ...companyGraph("omniaura/ditto", true),
      kgID: "app_ditto_owner",
    }
    const list = [graph("main", true), ditto]
    expect(findKnowledgeGraphByStorageKgID(list, "app_ditto_owner")).toBe(ditto)
    expect(
      findKnowledgeGraphByStorageKgID(list, "app_other_owner")
    ).toBeUndefined()
    expect(
      findKnowledgeGraphByStorageKgID(list, "omniaura/ditto")
    ).toBeUndefined()
    expect(findKnowledgeGraphByStorageKgID(list, "main")).toBeUndefined()
    expect(findKnowledgeGraphByStorageKgID(list, "")).toBeUndefined()
  })

  it("never treats a row whose alias is its storage id as a rename", () => {
    const raw = {
      ...graph("raw", true),
      alias: "app_raw_owner",
      kgID: "app_raw_owner",
    }
    expect(
      findKnowledgeGraphByStorageKgID([raw], "app_raw_owner")
    ).toBeUndefined()
  })
})

describe("findKnowledgeGraphByAlias", () => {
  it("treats leading @ as optional for read-only graph aliases", () => {
    const minos = graph("@minos", false)

    expect(findKnowledgeGraphByAlias([minos], "minos")).toBe(minos)
  })

  it("prefers exact aliases before normalized handle matches", () => {
    const exact = graph("minos", true)
    const handle = graph("@minos", false)

    expect(findKnowledgeGraphByAlias([handle, exact], "minos")).toBe(exact)
  })
})

describe("accessibleGraphAccessRefetchInterval", () => {
  it("polls while a visible graph is read-only", () => {
    expect(
      accessibleGraphAccessRefetchInterval({
        state: {
          data: {
            knowledgeGraphs: [graph("main", true), graph("@minos", false)],
          },
        },
      })
    ).toBe(ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS)
  })

  it("keeps polling while a writable company graph is visible", () => {
    expect(
      accessibleGraphAccessRefetchInterval({
        state: { data: { knowledgeGraphs: [companyGraph("team", true)] } },
      })
    ).toBe(ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS)
  })

  it("keeps polling while an externally owned writable graph is visible", () => {
    const sharedEditor = { ...graph("shared", true), owned: false }
    expect(
      accessibleGraphAccessRefetchInterval({
        state: { data: { knowledgeGraphs: [sharedEditor] } },
      })
    ).toBe(ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS)
  })

  it("stops polling when only a personal graph is visible", () => {
    expect(
      accessibleGraphAccessRefetchInterval({
        state: { data: { knowledgeGraphs: [graph("main", true)] } },
      })
    ).toBe(false)
  })

  it("does not poll before the first response", () => {
    expect(accessibleGraphAccessRefetchInterval({ state: {} })).toBe(false)
  })
})

describe("selectedKgWritable", () => {
  it("fails closed while authoritative access is pending", () => {
    expect(
      selectedKgWritable(
        { isPending: true, data: { knowledgeGraphs: [graph("main", true)] } },
        "main"
      )
    ).toBe(false)
  })

  it("fails closed for an unresolved alias", () => {
    expect(
      selectedKgWritable(
        { isPending: false, data: { knowledgeGraphs: [graph("main", true)] } },
        "@missing"
      )
    ).toBe(false)
  })

  it("uses retained authoritative data after a background error", () => {
    expect(
      selectedKgWritable(
        {
          isPending: false,
          data: { knowledgeGraphs: [graph("@shared", false)] },
        },
        "shared"
      )
    ).toBe(false)
    expect(
      selectedKgWritable(
        {
          isPending: false,
          data: { knowledgeGraphs: [graph("owned", true)] },
        },
        "owned"
      )
    ).toBe(true)
  })
})
