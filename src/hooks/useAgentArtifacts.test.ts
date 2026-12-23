import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactListResult,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import {
  acknowledgeAgentArtifactSave,
  agentArtifactDetailQueryKey,
  getAgentArtifactsNextPageParam,
  mergeAgentArtifactListPages,
  newestArtifactReadResult,
} from "./useAgentArtifacts"

describe("agent artifact detail cache scope", () => {
  it("isolates one artifact identity by account and canonical KG", () => {
    const personal = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      ""
    )
    const company = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      "app_company_owner"
    )
    const otherAccount = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-b",
      "app_company_owner"
    )

    expect(personal).toEqual([
      "agent-artifact",
      "main",
      "artifact-1",
      "user-a",
      "",
    ])
    expect(company).not.toEqual(personal)
    expect(otherAccount).not.toEqual(company)
  })

  it("atomically advances the exact scoped revision and ignores a late older response", () => {
    const queryClient = new QueryClient()
    const companyKey = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      "app_company_owner"
    )
    const personalKey = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      ""
    )
    const initial = artifact("artifact-1", "main", "2026-05-01T00:00:00.000Z")
    queryClient.setQueryData(companyKey, {
      artifact: initial,
      revision: 1,
      content: "company v1",
    })
    queryClient.setQueryData(personalKey, {
      artifact: initial,
      revision: 1,
      content: "personal v1",
    })

    acknowledgeAgentArtifactSave(
      queryClient,
      { ...initial, revision: 3 },
      "user-a",
      "app_company_owner",
      "company v3"
    )
    acknowledgeAgentArtifactSave(
      queryClient,
      { ...initial, revision: 2 },
      "user-a",
      "app_company_owner",
      "late company v2"
    )

    expect(queryClient.getQueryData(companyKey)).toMatchObject({
      revision: 3,
      content: "company v3",
    })
    expect(queryClient.getQueryData(personalKey)).toMatchObject({
      revision: 1,
      content: "personal v1",
    })
  })

  it("does not let a late refetch response roll the acknowledged revision back", () => {
    const current = {
      artifact: {
        ...artifact("artifact-1", "main", "2026-05-01T00:00:00.000Z"),
        revision: 3,
      },
      revision: 3,
      content: "v3",
    } as AgentArtifactReadResult
    const late = {
      ...current,
      revision: 2,
      content: "v2",
    }
    expect(newestArtifactReadResult(current, late)).toBe(current)
  })
})

const artifact = (
  id: string,
  agentId: string,
  updatedAt: string
): AgentArtifact => ({
  id,
  userId: "user-1",
  agentId,
  path: `${id}.md`,
  title: id,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: true,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: updatedAt,
  updatedAt,
})

const page = (
  items: AgentArtifact[],
  overrides: Partial<AgentArtifactListResult> = {}
): AgentArtifactListResult => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
  ...overrides,
})

describe("mergeAgentArtifactListPages", () => {
  it("combines all agent pages in newest-first order", () => {
    const merged = mergeAgentArtifactListPages(
      [
        page([artifact("main-old", "main", "2026-05-01T00:00:00.000Z")]),
        page([artifact("agent-new", "agent-1", "2026-05-02T00:00:00.000Z")]),
      ],
      1,
      10
    )

    expect(merged.items.map((item) => item.id)).toEqual([
      "agent-new",
      "main-old",
    ])
    expect(merged.total).toBe(2)
  })

  it("keeps fetching while any agent page has another page", () => {
    const merged = mergeAgentArtifactListPages(
      [
        page([artifact("main", "main", "2026-05-01T00:00:00.000Z")]),
        page([artifact("agent", "agent-1", "2026-05-02T00:00:00.000Z")], {
          nextPage: 2,
          total: 2,
        }),
      ],
      1,
      10
    )

    expect(merged.nextPage).toBe(2)
    expect(merged.total).toBe(3)
  })
})

describe("getAgentArtifactsNextPageParam", () => {
  // Drives the infinite query exactly like Solid Query would: fetch a page,
  // ask for the next param, repeat until it returns undefined. Throws if it
  // exceeds `cap` so a non-terminating resolver fails the test loudly.
  const drive = (
    fetchPage: (pageNumber: number) => AgentArtifactListResult,
    cap = 500
  ): number => {
    const allPages: AgentArtifactListResult[] = []
    let next: number | undefined = 1
    let requests = 0
    while (next !== undefined) {
      if (++requests > cap) {
        throw new Error(`pagination did not terminate within ${cap} requests`)
      }
      allPages.push(fetchPage(next))
      next = getAgentArtifactsNextPageParam(
        allPages[allPages.length - 1],
        allPages
      )
    }
    return requests
  }

  it("pages through an honest backend then stops", () => {
    const all = Array.from({ length: 25 }, (_, i) =>
      artifact(`a-${i}`, "main", "2026-05-01T00:00:00.000Z")
    )
    const requests = drive((pageNumber) => {
      const start = (pageNumber - 1) * 10
      const items = all.slice(start, start + 10)
      return page(items, {
        page: pageNumber,
        total: all.length,
        ...(start + items.length < all.length
          ? { nextPage: pageNumber + 1 }
          : {}),
      })
    })
    expect(requests).toBe(3)
  })

  it("stops when a page is empty even if the backend still advertises nextPage", () => {
    // Reproduces the spam bug: a stale/over-counted total keeps `nextPage` set
    // on pages that return no rows. The progress guard must terminate anyway.
    const requests = drive((pageNumber) =>
      pageNumber === 1
        ? page([artifact("only", "main", "2026-05-01T00:00:00.000Z")], {
            page: 1,
            total: 9999,
            nextPage: 2,
          })
        : page([], { page: pageNumber, total: 9999, nextPage: pageNumber + 1 })
    )
    expect(requests).toBe(2)
  })

  it("stops when pages keep repeating the same artifacts (no forward progress)", () => {
    const requests = drive((pageNumber) =>
      page([artifact("dup", "main", "2026-05-01T00:00:00.000Z")], {
        page: pageNumber,
        total: 9999,
        nextPage: pageNumber + 1,
      })
    )
    expect(requests).toBe(2)
  })

  it("stops when the merged total is over-counted relative to real rows", () => {
    // All-agents mode: merged total is the SUM of per-agent counts, which can
    // exceed the number of distinct rows actually returnable. Must not loop.
    const distinct = [
      artifact("m1", "main", "2026-05-01T00:00:00.000Z"),
      artifact("a1", "agent-1", "2026-05-01T00:00:00.000Z"),
    ]
    const requests = drive((pageNumber) =>
      pageNumber === 1
        ? page(distinct, { page: 1, total: 100, nextPage: 2 })
        : page([], { page: pageNumber, total: 100, nextPage: pageNumber + 1 })
    )
    expect(requests).toBe(2)
  })

  it("returns undefined immediately for an empty first page", () => {
    expect(
      getAgentArtifactsNextPageParam(page([], { total: 50, nextPage: 2 }), [
        page([], { total: 50, nextPage: 2 }),
      ])
    ).toBeUndefined()
  })
})
