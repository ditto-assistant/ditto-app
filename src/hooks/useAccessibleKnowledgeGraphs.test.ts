import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  ACCESSIBLE_GRAPH_ACCESS_REFRESH_MS,
  accessibleGraphAccessRefetchInterval,
  findKnowledgeGraphByAlias,
} from "@/hooks/useAccessibleKnowledgeGraphs"

const graph = (alias: string, canWrite: boolean): AccessibleKnowledgeGraph => ({
  alias,
  kgID: `user_memories_${alias.replace(/^@/, "")}`,
  isMain: false,
  appID: "",
  canRead: true,
  canWrite,
  name: alias,
  owned: canWrite,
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

  it("stops polling once every visible graph is writable", () => {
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
