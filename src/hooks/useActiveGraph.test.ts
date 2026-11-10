import { renderHook } from "@solidjs/testing-library"
import { createMemo, createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activeGraphTargetMatches,
  useActiveGraphKgID,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "./useActiveGraph"

const mocks = vi.hoisted(() => ({
  alias: "main",
  // Replaces `query` for tests that need a getter-backed query result.
  queryOverride: undefined as unknown,
  setAlias: vi.fn(),
  query: {
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
    data: { knowledgeGraphs: [] as Record<string, unknown>[] },
  },
  resolvedQuery: {
    isLoading: false,
    isPending: false,
    isSuccess: false,
    data: undefined as Record<string, unknown> | undefined,
  },
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias,
  canonicalizeActiveGraphAlias: mocks.setAlias,
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate.replace(/^@/, "") === requested.replace(/^@/, ""),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => mocks.queryOverride ?? mocks.query,
  findKnowledgeGraphByAlias: (list: Record<string, unknown>[], alias: string) =>
    list.find(
      (graph) =>
        String(graph.alias).replace(/^@/, "") === alias.replace(/^@/, "")
    ),
  findKnowledgeGraphByStorageKgID: (
    list: Record<string, unknown>[],
    value: string
  ) =>
    value && value !== "main"
      ? list.find(
          (graph) =>
            graph.kgID === value && graph.alias && graph.alias !== value
        )
      : undefined,
  useResolvedAccessibleKnowledgeGraphAlias: () => mocks.resolvedQuery,
}))

describe("useActiveGraphState", () => {
  beforeEach(() => {
    mocks.alias = "main"
    mocks.queryOverride = undefined
    mocks.query.isLoading = false
    mocks.query.isPending = false
    mocks.query.data = { knowledgeGraphs: [] }
    mocks.resolvedQuery.isLoading = false
    mocks.resolvedQuery.isPending = false
    mocks.resolvedQuery.isSuccess = false
    mocks.resolvedQuery.data = undefined
    mocks.setAlias.mockReset()
  })

  it("keeps personal main authoritative even while graph discovery is pending", () => {
    mocks.query.isPending = true
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toEqual({
      alias: "main",
      kgID: "",
      status: "main",
      label: "Personal Space",
      canWrite: true,
      canAdminister: true,
      ready: true,
    })
  })

  it("lets only a graph owner or admin moderate teammates' queued turns", () => {
    mocks.alias = "team-space"
    for (const [role, canAdminister] of [
      ["owner", true],
      ["admin", true],
      ["editor", false],
      ["viewer", false],
    ] as const) {
      mocks.query.data = {
        knowledgeGraphs: [
          { alias: "team-space", kgID: "app_team_owner", canWrite: true, role },
        ],
      }
      const { result } = renderHook(useActiveGraphState)
      expect(result().canAdminister).toBe(canAdminister)
    }
  })

  // DITTO-2346: CLI 3.6.1 printed `?graph=<storage kgID>` session links.
  it("canonicalizes a listed graph's storage KG ID to its alias without resolving under it", () => {
    mocks.alias = "app_ditto-30c005_owner"
    mocks.query.data = {
      knowledgeGraphs: [
        { alias: "main", kgID: "user_memories_viewer", isMain: true },
        {
          alias: "omniaura/ditto",
          kgID: "app_ditto-30c005_owner",
          canWrite: true,
          role: "owner",
        },
      ],
    }
    const { result } = renderHook(useActiveGraphState)
    flush()

    expect(mocks.setAlias).toHaveBeenCalledWith(
      "omniaura/ditto",
      "app_ditto-30c005_owner"
    )
    expect(result()).toMatchObject({
      alias: "app_ditto-30c005_owner",
      kgID: "",
      status: "loading",
      canWrite: false,
      ready: false,
    })
  })

  it("leaves an unlisted storage KG ID unavailable instead of opening another graph", () => {
    mocks.alias = "app_foreign_other"
    mocks.query.data = {
      knowledgeGraphs: [
        { alias: "main", kgID: "user_memories_viewer", isMain: true },
        { alias: "omniaura/ditto", kgID: "app_ditto-30c005_owner" },
      ],
    }
    const { result } = renderHook(useActiveGraphState)
    flush()

    expect(mocks.setAlias).not.toHaveBeenCalled()
    expect(result()).toMatchObject({ status: "missing", ready: false })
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

  it.each([false, true])(
    "preserves a custom Main Space name (company main=%s)",
    (isCompanyMain) => {
      mocks.alias = "custom-space"
      mocks.query.data = {
        knowledgeGraphs: [
          {
            alias: "custom-space",
            kgID: "app_custom_owner",
            isMain: false,
            isCompanyMain,
            name: "Main Space",
            canWrite: true,
          },
        ],
      }
      const { result } = renderHook(useActiveGraphState)

      expect(result()).toMatchObject({
        alias: "custom-space",
        kgID: "app_custom_owner",
        status: "resolved",
        label: "Main Space",
      })
    }
  )

  it("exposes no readable KG while a non-main alias is loading", () => {
    mocks.alias = "team-space"
    mocks.query.isPending = true
    const { result } = renderHook(useActiveGraphKgID)

    expect(result()).toBeUndefined()
  })

  it("keeps a stale non-main alias unavailable instead of falling back", () => {
    mocks.alias = "removed-space"
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toMatchObject({
      alias: "removed-space",
      kgID: "",
      status: "missing",
      label: "Unavailable Space",
      canWrite: false,
      ready: false,
    })
  })

  it("exposes no readable KG for an inaccessible or deleted alias", () => {
    mocks.alias = "removed-space"
    const { result } = renderHook(useActiveGraphKgID)

    expect(result()).toBeUndefined()
  })

  it("maps only explicit Personal Main to the empty KG sentinel", () => {
    const { result } = renderHook(useActiveGraphKgID)

    expect(result()).toBe("")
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
          companyID: "company-id",
          companySlug: "omniaura",
          companyName: "Omniaura",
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
      canAdminister: false,
      ready: true,
      companyID: "company-id",
      companySlug: "omniaura",
      companyName: "Omniaura",
    })

    const target = writableActiveGraphTarget(result())
    expect(target).toMatchObject({
      kgID: "app_team_owner",
      companyID: "company-id",
      companySlug: "omniaura",
    })
  })

  it("keeps a redirected company path pending until the resolver answers", () => {
    mocks.alias = "omniaura/old-engineering"
    mocks.resolvedQuery.isPending = true
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toMatchObject({
      alias: "omniaura/old-engineering",
      status: "loading",
      canWrite: false,
      ready: false,
    })
  })

  it("resolves a redirected company path without changing its durable KG", () => {
    mocks.alias = "omniaura/old-engineering"
    mocks.resolvedQuery.isSuccess = true
    mocks.resolvedQuery.data = {
      alias: "omniaura/engineering",
      kgID: "app_engineering_company-owner",
      name: "Engineering",
      canWrite: true,
    }
    const { result } = renderHook(useActiveGraphState)

    expect(result()).toEqual({
      alias: "omniaura/old-engineering",
      kgID: "app_engineering_company-owner",
      status: "resolved",
      label: "Engineering",
      canWrite: true,
      canAdminister: false,
      ready: true,
    })
    expect(mocks.setAlias).toHaveBeenCalledWith(
      "omniaura/engineering",
      "omniaura/old-engineering"
    )
  })

  it("refuses unresolved, invalid, and read-only artifact write targets", () => {
    for (const graph of [
      {
        alias: "slow",
        kgID: "",
        status: "loading" as const,
        label: "Loading Space…",
        canWrite: false,
        ready: false,
      },
      {
        alias: "missing",
        kgID: "",
        status: "missing" as const,
        label: "Unavailable Space",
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

  // DITTO-2142. In solid-query v6 a tracked `.data` read joins Solid's async
  // graph, and a space switch mounts readers that refetch a stale access list.
  // Read tracked, this memo went pending under the switch's navigation and the
  // app stayed on the old space until a reload. The oracle: reading `data`
  // touches a signal, and the state must not subscribe to it, while a new
  // answer (a `dataUpdatedAt` change) still recomputes it.
  // The Settings freeze: every reader of the state mounts more access-list
  // observers, and the list query re-notifies when they change. If an
  // unchanged state (a Space not in the list yet, or a resolved one) re-ran
  // its readers, that loop never settled within one flush.
  it("does not re-run its readers when a recompute yields the same state", () => {
    const [dataUpdatedAt, setDataUpdatedAt] = createSignal(1, {
      ownedWrite: true,
    })
    const list = [
      { alias: "team-space", kgID: "app_team_owner", canWrite: true },
    ]
    mocks.queryOverride = {
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      status: "success",
      fetchStatus: "idle",
      get dataUpdatedAt() {
        return dataUpdatedAt()
      },
      get data() {
        return { knowledgeGraphs: list }
      },
    }
    for (const [alias, status] of [
      ["just-created-space", "missing"],
      ["team-space", "resolved"],
    ] as const) {
      mocks.alias = alias
      let runs = 0
      const { result, cleanup } = renderHook(() => {
        const state = useActiveGraphState()
        return createMemo(() => {
          runs += 1
          return state()
        })
      })
      expect(result()).toMatchObject({ status })
      expect(runs).toBe(1)
      setDataUpdatedAt((n) => n + 1)
      flush()
      setDataUpdatedAt((n) => n + 1)
      flush()
      expect(result()).toMatchObject({ status })
      expect(runs).toBe(1)
      cleanup()
    }
  })

  it("follows a refetched access list without subscribing to its data", () => {
    mocks.alias = "team-space"
    const [dataReads, setDataReads] = createSignal(0, { ownedWrite: true })
    const [dataUpdatedAt, setDataUpdatedAt] = createSignal(1, {
      ownedWrite: true,
    })
    let canWrite = true
    mocks.queryOverride = {
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      status: "success",
      fetchStatus: "fetching",
      get dataUpdatedAt() {
        return dataUpdatedAt()
      },
      get data() {
        dataReads()
        return {
          knowledgeGraphs: [
            { alias: "team-space", kgID: "app_team_owner", canWrite },
          ],
        }
      },
    }
    let runs = 0
    const { result } = renderHook(() => {
      const state = useActiveGraphState()
      // Re-runs exactly when the state changes.
      return createMemo(() => {
        runs += 1
        return state()
      })
    })
    expect(result()).toMatchObject({ status: "resolved", canWrite: true })
    expect(runs).toBe(1)

    setDataReads(1)
    flush()
    expect(result()).toMatchObject({ status: "resolved", canWrite: true })
    expect(runs).toBe(1)

    canWrite = false
    setDataUpdatedAt(2)
    flush()
    expect(result()).toMatchObject({ status: "resolved", canWrite: false })
  })
})
