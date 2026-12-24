import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createComponent, createMemo, flush } from "solid-js"
import type { JSX } from "@solidjs/web"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activeGraphCanChat,
  activeGraphTargetMatches,
  chatableActiveGraphTarget,
  chatableActiveGraphTargetMatches,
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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias,
  canonicalizeActiveGraphAlias: mocks.setAlias,
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate.replace(/^@/, "") === requested.replace(/^@/, ""),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", async (importOriginal) => ({
  // The real cache reader: each render seeds the cache below.
  useCachedAccessibleKnowledgeGraphs: (
    await importOriginal<
      typeof import("@/hooks/useAccessibleKnowledgeGraphs")
    >()
  ).useCachedAccessibleKnowledgeGraphs,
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

// The state reads the access list from the query cache (DITTO-2802), so each
// render seeds the cache with the list the test set up.
const ACCESS_KEY = ["accessibleKnowledgeGraphs", "u1"]
let queryClient: QueryClient
function renderState<T>(hook: () => T) {
  queryClient.setQueryData(ACCESS_KEY, mocks.query.data)
  return renderHook(hook, {
    wrapper: (props: { children: JSX.Element }) =>
      createComponent(QueryClientProvider, {
        client: queryClient,
        get children() {
          return props.children
        },
      }),
  })
}
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("useActiveGraphState", () => {
  beforeEach(() => {
    queryClient = new QueryClient()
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
    const { result } = renderState(useActiveGraphState)

    expect(result()).toEqual({
      alias: "main",
      kgID: "",
      status: "main",
      label: "Personal Space",
      canWrite: true,
      canChat: true,
      canAdminister: true,
      owned: true,
      mode: "personal",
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
      const { result } = renderState(useActiveGraphState)
      expect(result().canAdminister).toBe(canAdminister)
    }
  })

  it("marks student Spaces with isStudent and canChat without KG write rights", () => {
    mocks.alias = "test-org/test-course"
    mocks.query.data = {
      knowledgeGraphs: [
        {
          alias: "test-org/test-course",
          kgID: "app_test-course_owner",
          name: "Test Course",
          canWrite: false,
          canChat: true,
          role: "student",
        },
      ],
    }
    const { result } = renderState(useActiveGraphState)
    expect(result().role).toBe("student")
    expect(result().isStudent).toBe(true)
    expect(result().canChat).toBe(true)
    expect(result().canWrite).toBe(false)
    expect(result().canAdminister).toBe(false)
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
    const { result } = renderState(useActiveGraphState)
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
    const { result } = renderState(useActiveGraphState)
    flush()

    expect(mocks.setAlias).not.toHaveBeenCalled()
    expect(result()).toMatchObject({ status: "missing", ready: false })
  })

  it("does not reinterpret a pending non-main alias as personal main", () => {
    mocks.alias = "team-space"
    mocks.query.isPending = true
    const { result } = renderState(useActiveGraphState)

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
      const { result } = renderState(useActiveGraphState)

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
    const { result } = renderState(useActiveGraphKgID)

    expect(result()).toBeUndefined()
  })

  it("keeps a stale non-main alias unavailable instead of falling back", () => {
    mocks.alias = "removed-space"
    const { result } = renderState(useActiveGraphState)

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
    const { result } = renderState(useActiveGraphKgID)

    expect(result()).toBeUndefined()
  })

  it("maps only explicit Personal Main to the empty KG sentinel", () => {
    const { result } = renderState(useActiveGraphKgID)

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
    const { result } = renderState(useActiveGraphState)

    expect(result()).toEqual({
      alias: "team-space",
      kgID: "app_team_owner",
      status: "resolved",
      label: "Team Space",
      canWrite: true,
      canChat: true,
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
    const { result } = renderState(useActiveGraphState)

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
    const { result } = renderState(useActiveGraphState)

    expect(result()).toEqual({
      alias: "omniaura/old-engineering",
      kgID: "app_engineering_company-owner",
      status: "resolved",
      label: "Engineering",
      canWrite: true,
      canChat: true,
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

  // DITTO-2142, DITTO-2802. In solid-query v6, `.data` of a refetching
  // query waits on the fetch in flight, tracked or not: `untrack` is no
  // opt-out in Solid 2. Read that way, every access refetch left this state
  // pending, a space switch inside the window never landed, and cache
  // listeners keyed on the graph threw into query-core. The oracle: reading
  // `accessible.data` throws, as a pending read does, and the state must
  // still resolve from the cache and follow a new answer.
  it("never reads the access query's data, and follows the cached list", async () => {
    mocks.alias = "team-space"
    mocks.query.data = {
      knowledgeGraphs: [
        { alias: "team-space", kgID: "app_team_owner", canWrite: true },
      ],
    }
    mocks.queryOverride = {
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      status: "success",
      fetchStatus: "fetching",
      get data() {
        throw new Error("read accessible.data (pending while refetching)")
      },
    }
    const { result } = renderState(useActiveGraphState)
    expect(result()).toMatchObject({ status: "resolved", canWrite: true })

    queryClient.setQueryData(ACCESS_KEY, {
      knowledgeGraphs: [
        { alias: "team-space", kgID: "app_team_owner", canWrite: false },
      ],
    })
    await nextTask()
    flush()
    expect(result()).toMatchObject({ status: "resolved", canWrite: false })
  })

  // The Settings freeze: every reader of the state mounts more access-list
  // observers, and the list query re-notifies when they change. If an
  // unchanged state (a Space not in the list yet, or a resolved one) re-ran
  // its readers, that loop never settled within one flush.
  it("does not re-run its readers when a recompute yields the same state", async () => {
    const list = [
      { alias: "team-space", kgID: "app_team_owner", canWrite: true },
    ]
    mocks.query.data = { knowledgeGraphs: list }
    for (const [alias, status] of [
      ["just-created-space", "missing"],
      ["team-space", "resolved"],
    ] as const) {
      mocks.alias = alias
      let runs = 0
      const { result, cleanup } = renderState(() => {
        const state = useActiveGraphState()
        return createMemo(() => {
          runs += 1
          return state()
        })
      })
      expect(result()).toMatchObject({ status })
      expect(runs).toBe(1)
      for (let i = 0; i < 2; i++) {
        queryClient.setQueryData(ACCESS_KEY, { knowledgeGraphs: [...list] })
        await nextTask()
        flush()
      }
      expect(result()).toMatchObject({ status })
      expect(runs).toBe(1)
      cleanup()
    }
  })

  it("allows student Spaces to chat without granting KG write access", () => {
    mocks.alias = "course-101"
    mocks.query.data = {
      knowledgeGraphs: [
        {
          alias: "course-101",
          kgID: "app_course_owner",
          name: "Course 101",
          role: "student",
          canRead: true,
          canChat: true,
          canWrite: false,
        },
      ],
    }
    const { result } = renderState(useActiveGraphState)
    expect(result()).toMatchObject({
      status: "resolved",
      ready: true,
      canWrite: false,
      canChat: true,
    })
    expect(activeGraphCanChat(result())).toBe(true)
    expect(writableActiveGraphTarget(result())).toBeNull()
    const chatTarget = chatableActiveGraphTarget(result())
    expect(chatTarget).toEqual({
      alias: "course-101",
      kgID: "app_course_owner",
      label: "Course 101",
      companyID: undefined,
      companySlug: undefined,
      companyName: undefined,
    })
    expect(chatableActiveGraphTargetMatches(chatTarget!, result())).toBe(true)
  })
})
