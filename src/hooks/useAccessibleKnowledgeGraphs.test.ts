import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { findKnowledgeGraphByAlias } from "@/hooks/useAccessibleKnowledgeGraphs"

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
