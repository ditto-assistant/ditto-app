import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activeGraphTargetMatches,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "./useActiveGraph"

const mocks = vi.hoisted(() => ({
  alias: "main",
  query: {
    isLoading: false,
    isPending: false,
    data: { knowledgeGraphs: [] as Record<string, unknown>[] },
  },
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias,
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate.replace(/^@/, "") === requested.replace(/^@/, ""),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => mocks.query,
}))

describe("useActiveGraphState", () => {
  beforeEach(() => {
    mocks.alias = "main"
    mocks.query.isLoading = false
    mocks.query.isPending = false
    mocks.query.data = { knowledgeGraphs: [] }
  })

  it("keeps personal main authoritative even while graph discovery is pending", () => {
    mocks.query.isPending = true
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toEqual({
      alias: "main",
      kgID: "",
      status: "main",
      label: "Main memory",
      canWrite: true,
      ready: true,
    })
  })

  it("does not reinterpret a pending non-main alias as personal main", () => {
    mocks.alias = "team-space"
    mocks.query.isPending = true
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toMatchObject({
      alias: "team-space",
      kgID: "",
      status: "loading",
      canWrite: false,
      ready: false,
    })
  })

  it("keeps a stale non-main alias unavailable instead of falling back", () => {
    mocks.alias = "removed-space"
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toMatchObject({
      alias: "removed-space",
      kgID: "",
      status: "missing",
      label: "Unavailable workspace",
      canWrite: false,
      ready: false,
    })
  })

  it("resolves normalized aliases to an exact concrete write target", () => {
    mocks.alias = "team-space"
    mocks.query.data = {
      knowledgeGraphs: [
        {
          alias: "@team-space",
          kgID: "app_team_owner",
          name: "Team Space",
          canWrite: true,
        },
      ],
    }
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toEqual({
      alias: "team-space",
      kgID: "app_team_owner",
      status: "resolved",
      label: "Team Space",
      canWrite: true,
      ready: true,
    })
  })

  it("refuses unresolved, invalid, and read-only artifact write targets", () => {
    for (const graph of [
      {
        alias: "slow",
        kgID: "",
        status: "loading" as const,
        label: "Loading workspace…",
        canWrite: false,
        ready: false,
      },
      {
        alias: "missing",
        kgID: "",
        status: "missing" as const,
        label: "Unavailable workspace",
        canWrite: false,
        ready: false,
      },
      {
        alias: "shared",
        kgID: "app_shared_owner",
        status: "resolved" as const,
        label: "Shared",
        canWrite: false,
        ready: true,
      },
    ]) {
      expect(writableActiveGraphTarget(graph)).toBeNull()
    }
  })

  it("detects a workspace switch after an artifact write target is captured", () => {
    const target = {
      alias: "space-a",
      kgID: "app_a_owner",
      label: "Space A",
    }
    expect(
      activeGraphTargetMatches(target, {
        alias: "space-b",
        kgID: "app_b_owner",
        status: "resolved",
        label: "Space B",
        canWrite: true,
        ready: true,
      })
    ).toBe(false)
  })
})
