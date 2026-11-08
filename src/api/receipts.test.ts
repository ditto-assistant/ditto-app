import { describe, expect, it } from "vitest"
import {
  fetchReceiptsPage,
  isOlderThan,
  type ReceiptPageAnchor,
  type ReceiptsResponse,
} from "./receipts"

const PAGE = 25

/**
 * A fake receipts endpoint over a live, newest-first list that pages by
 * offset exactly like GET /api/v5/me/receipts (timestamp DESC, id DESC).
 */
function liveEndpoint(initial: number) {
  let nextID = 1
  let rows: ReceiptsResponse["receipts"] = []
  const insert = (count: number) => {
    for (let i = 0; i < count; i++) {
      const id = nextID++
      rows = [
        {
          id,
          // Same second for many rows, so ordering falls through to the
          // fraction and then the id, as on a busy account.
          timestamp: `2026-11-07T14:10:00.${String(id).padStart(6, "0")}Z`,
          leg: "byok",
          dittoTokens: 0,
          estimatedTokens: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cachedInputTokens: 0,
        },
        ...rows,
      ]
    }
  }
  insert(initial)
  const requests: string[] = []
  const load = async (path: string): Promise<ReceiptsResponse> => {
    requests.push(path)
    const params = new URL(path, "http://test").searchParams
    const limit = Number(params.get("limit"))
    const offset = Number(params.get("offset") ?? 0)
    return {
      receipts: rows.slice(offset, offset + limit),
      summary: [
        { leg: "byok", calls: rows.length, dittoTokens: 0, estimatedTokens: 0 },
      ],
    }
  }
  return { insert, load, requests, ids: () => rows.map((r) => r.id) }
}

async function browse(
  endpoint: ReturnType<typeof liveEndpoint>,
  pages: number,
  between: (page: number) => void
) {
  const seen: number[] = []
  let emptyPages = 0
  let anchor: ReceiptPageAnchor = { offset: 0 }
  for (let page = 0; page < pages; page++) {
    const result = await fetchReceiptsPage(endpoint.load, {
      leg: "",
      app: "",
      days: 30,
      page,
      pageSize: PAGE,
      anchor,
    })
    // The range label starts after the rows already shown, empty pages
    // included, so it never jumps ahead of what the reader saw.
    expect(result.shownBefore).toBe(seen.length)
    seen.push(...result.receipts.map((r) => r.id))
    if (result.receipts.length === 0) emptyPages++
    if (!result.hasNext) break
    // The section turns pages with exactly this anchor.
    anchor = result.nextAnchor
    between(page)
  }
  return Object.assign(seen, { emptyPages })
}

describe("fetchReceiptsPage", () => {
  it("never repeats or skips a receipt when new ones arrive between pages", async () => {
    const endpoint = liveEndpoint(100)
    const snapshot = endpoint.ids()
    // A few calls land after every page turn.
    const seen = await browse(endpoint, 10, () => endpoint.insert(3))

    expect(new Set(seen).size).toBe(seen.length)
    expect([...seen]).toEqual(snapshot)
  })

  it("recovers when more receipts arrive than the slack covers", async () => {
    const endpoint = liveEndpoint(100)
    const snapshot = endpoint.ids()
    // A burst far larger than one page plus slack.
    const seen = await browse(endpoint, 10, (page) => {
      if (page === 0) endpoint.insert(140)
    })

    expect([...seen]).toEqual(snapshot)
  })

  it("keeps its place when a burst outlasts every catch-up fetch", async () => {
    const endpoint = liveEndpoint(100)
    const snapshot = endpoint.ids()
    // More new receipts than the bounded catch-up fetches can skip in one
    // page turn, so a page comes back empty and the next turn resumes.
    const seen = await browse(endpoint, 20, (page) => {
      if (page === 0) endpoint.insert(5000)
    })

    expect(seen.emptyPages).toBeGreaterThan(0)
    expect([...seen]).toEqual(snapshot)
  })

  it("matches plain offset paging when nothing changes", async () => {
    const endpoint = liveEndpoint(60)
    const seen = await browse(endpoint, 10, () => {})
    expect([...seen]).toEqual(endpoint.ids())
    expect(endpoint.requests[0]).toContain(`limit=${PAGE + 1}`)
    expect(endpoint.requests[0]).not.toContain("offset=")
  })
})

describe("isOlderThan", () => {
  it("orders like the backend: timestamp desc, then id desc", () => {
    const cursor = { timestamp: "2026-11-07T14:10:00.5Z", id: 10 }
    expect(
      isOlderThan({ timestamp: "2026-11-07T14:09:59Z", id: 99 }, cursor)
    ).toBe(true)
    expect(
      isOlderThan({ timestamp: "2026-11-07T14:10:00.6Z", id: 1 }, cursor)
    ).toBe(false)
    // Same instant written with different precision: the id decides.
    expect(
      isOlderThan({ timestamp: "2026-11-07T14:10:00.500000Z", id: 9 }, cursor)
    ).toBe(true)
    expect(
      isOlderThan({ timestamp: "2026-11-07T14:10:00.500000Z", id: 10 }, cursor)
    ).toBe(false)
    // Sub-millisecond differences that Date.parse alone would erase.
    expect(
      isOlderThan(
        { timestamp: "2026-11-07T14:10:00.500000001Z", id: 1 },
        { timestamp: "2026-11-07T14:10:00.500000002Z", id: 0 }
      )
    ).toBe(true)
  })
})
