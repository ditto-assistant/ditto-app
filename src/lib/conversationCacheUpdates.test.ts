import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/memories"
import {
  commandRowIndex,
  type ConversationInfiniteData,
  finalizePendingPairOutput,
  insertPendingPair,
  mapPendingPairInput,
  reconcileConfirmedPair,
  removeMemoryFromAllPages,
  removePendingPairFromFirstPage,
  swapPendingPairId,
} from "./conversationCacheUpdates"

function mem(id: string, extra: Partial<Memory> = {}): Memory {
  return {
    id,
    input: [{ type: "text", content: `in-${id}` }],
    output: [],
    timestamp: new Date(0),
    score: 0,
    vector_distance: 0,
    depth: 0,
    ...extra,
  }
}

function data(
  pages: Array<{ items: Memory[]; nextCursor: string }>
): ConversationInfiniteData {
  return { pages, pageParams: pages.map(() => "") }
}

describe("insertPendingPair", () => {
  it("creates the first page when the cache is empty (undefined)", () => {
    const pending = mem("pending-1")
    const result = insertPendingPair(undefined, pending)
    expect(result).toEqual({
      pages: [{ items: [pending], nextCursor: "" }],
      pageParams: [""],
    })
  })

  it("creates a first page when pages is empty but object exists", () => {
    const pending = mem("pending-1")
    const result = insertPendingPair(data([]), pending)
    expect(result.pages).toEqual([{ items: [pending], nextCursor: "" }])
  })

  it("prepends to page 0 and leaves later pages untouched", () => {
    const existing = mem("a")
    const older = mem("b")
    const pending = mem("pending-1")
    const input = data([
      { items: [existing], nextCursor: "c1" },
      { items: [older], nextCursor: "" },
    ])
    const result = insertPendingPair(input, pending)
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["pending-1", "a"])
    expect(result.pages[0].nextCursor).toBe("c1")
    // Later page kept by reference (no needless churn).
    expect(result.pages[1]).toBe(input.pages[1])
  })

  it("keeps an older turn behind newer queued synthetic rows on page 0", () => {
    const newerQueued = mem("sending-b", {
      timestamp: new Date("2026-11-28T01:40:00Z"),
    })
    const olderPair = mem("pair-0", {
      timestamp: new Date("2026-11-28T01:00:00Z"),
    })
    const reassertedOlder = mem("remote-a", {
      timestamp: new Date("2026-11-28T01:27:00Z"),
    })
    const input = data([{ items: [newerQueued, olderPair], nextCursor: "" }])
    const result = insertPendingPair(input, reassertedOlder)
    expect(result.pages[0].items.map((m) => m.id)).toEqual([
      "sending-b",
      "remote-a",
      "pair-0",
    ])
  })
})

describe("removePendingPairFromFirstPage", () => {
  it("removes only from page 0, keeping same-id rows on later pages", () => {
    const input = data([
      { items: [mem("pending-1"), mem("a")], nextCursor: "c1" },
      { items: [mem("pending-1")], nextCursor: "" },
    ])
    const result = removePendingPairFromFirstPage(input, "pending-1")!
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["a"])
    // Page 1 kept by reference and untouched.
    expect(result.pages[1]).toBe(input.pages[1])
  })

  it("passes undefined through", () => {
    expect(removePendingPairFromFirstPage(undefined, "x")).toBeUndefined()
  })
})

describe("removeMemoryFromAllPages", () => {
  it("removes the id from every page", () => {
    const input = data([
      { items: [mem("del"), mem("a")], nextCursor: "c1" },
      { items: [mem("b"), mem("del")], nextCursor: "" },
    ])
    const result = removeMemoryFromAllPages(input, "del")!
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["a"])
    expect(result.pages[1].items.map((m) => m.id)).toEqual(["b"])
  })

  it("passes undefined through", () => {
    expect(removeMemoryFromAllPages(undefined, "x")).toBeUndefined()
  })
})

describe("mapPendingPairInput", () => {
  it("re-maps only the matching pair's input on page 0", () => {
    const input = data([
      { items: [mem("pending-1"), mem("a")], nextCursor: "" },
    ])
    const result = mapPendingPairInput(input, "pending-1", (parts) =>
      parts.map((p) => ({ ...p, safety: { flagged: true } }))
    )!
    expect(result.pages[0].items[0].input?.[0]).toMatchObject({
      safety: { flagged: true },
    })
    // Non-matching row untouched by reference.
    expect(result.pages[0].items[1]).toBe(input.pages[0].items[1])
  })

  it("passes undefined through", () => {
    expect(mapPendingPairInput(undefined, "x", (p) => p)).toBeUndefined()
  })
})

describe("finalizePendingPairOutput", () => {
  it("creates a first page when cache is empty", () => {
    const finalized = mem("pending-1", {
      output: [{ type: "text", content: "hi" }],
    })
    const result = finalizePendingPairOutput(undefined, "pending-1", finalized)
    expect(result.pages).toEqual([{ items: [finalized], nextCursor: "" }])
  })

  it("writes output in place and KEEPS the temp id (DOM stability)", () => {
    const input = data([
      { items: [mem("pending-1"), mem("a")], nextCursor: "" },
    ])
    const finalized = mem("pending-1", {
      output: [{ type: "text", content: "answer" }],
    })
    const result = finalizePendingPairOutput(input, "pending-1", finalized)
    // Id unchanged in phase 1.
    expect(result.pages[0].items[0].id).toBe("pending-1")
    expect(result.pages[0].items[0].output).toEqual([
      { type: "text", content: "answer" },
    ])
    // Sibling row untouched by reference.
    expect(result.pages[0].items[1]).toBe(input.pages[0].items[1])
  })

  it("prepends the finalized message when the pending pair is gone", () => {
    const input = data([{ items: [mem("a")], nextCursor: "" }])
    const finalized = mem("pending-1", {
      output: [{ type: "text", content: "answer" }],
    })
    const result = finalizePendingPairOutput(input, "pending-1", finalized)
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["pending-1", "a"])
  })

  it("places a fallback finalized turn behind newer queued synthetic rows", () => {
    const newerQueued = mem("remote-b", {
      timestamp: new Date("2026-11-28T01:40:00Z"),
    })
    const olderPair = mem("pair-0", {
      timestamp: new Date("2026-11-28T01:00:00Z"),
    })
    const finalizedA = mem("remote-a", {
      timestamp: new Date("2026-11-28T01:27:00Z"),
      output: [{ type: "text", content: "answer A" }],
    })
    const input = data([{ items: [newerQueued, olderPair], nextCursor: "" }])
    const result = finalizePendingPairOutput(input, "remote-a", finalizedA)
    expect(result.pages[0].items.map((m) => m.id)).toEqual([
      "remote-b",
      "remote-a",
      "pair-0",
    ])
  })

  it("does not duplicate an already-hydrated canonical row when pending is absent", () => {
    const hydrated = mem("mem-a", {
      output: [{ type: "text", content: "canonical" }],
    })
    const input = data([{ items: [hydrated], nextCursor: "" }])
    const finalized = mem("mem-a", {
      output: [{ type: "text", content: "streamed" }],
    })
    const result = finalizePendingPairOutput(input, "pending-a", finalized)
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["mem-a"])
    expect(result.pages[0].items[0].output).toEqual([
      { type: "text", content: "canonical" },
    ])
  })
})

describe("swapPendingPairId", () => {
  it("swaps temp id to the real pair id on page 0 only", () => {
    const input = data([
      { items: [mem("pending-1"), mem("a")], nextCursor: "" },
      { items: [mem("pending-1")], nextCursor: "" },
    ])
    const result = swapPendingPairId(input, "pending-1", "real-42")!
    expect(result.pages[0].items.map((m) => m.id)).toEqual(["real-42", "a"])
    // Later page never rewritten.
    expect(result.pages[1]).toBe(input.pages[1])
  })

  it("drops the pending duplicate instead of creating two rows when the real id is already hydrated", () => {
    const input = data([
      { items: [mem("pending-1"), mem("a")], nextCursor: "" },
      { items: [mem("real-42")], nextCursor: "cursor-1" },
    ])
    const result = swapPendingPairId(input, "pending-1", "real-42")!
    const allIds = result.pages.flatMap((p) => p.items.map((m) => m.id))
    expect(allIds).toEqual(["a", "real-42"])
  })

  it("passes undefined through", () => {
    expect(swapPendingPairId(undefined, "x", "y")).toBeUndefined()
  })
})

describe("reconcileConfirmedPair", () => {
  it("adopts only one completed pair and preserves independent pages, cursors and provenance", () => {
    const imported = mem("imported", { source: "chat:groupme:group" })
    const partial = mem("canonical", {
      source: "connector_private",
      authorUID: "author",
      sourceContext: "canonical-provenance",
    })
    const unrelated = mem("unrelated")
    const before = data([
      { items: [partial, imported, mem("pending")], nextCursor: "view-cursor" },
      { items: [mem("canonical"), unrelated], nextCursor: "older-view-cursor" },
    ])
    const snapshot = JSON.stringify(before)
    const receipt = mem("canonical", {
      output: [{ type: "text", content: "Confirmed answer" }],
    })
    const after = reconcileConfirmedPair(before, "pending", receipt)
    expect(
      after.pages.flatMap((page) => page.items).map((item) => item.id)
    ).toEqual(["canonical", "imported", "unrelated"])
    expect(after.pages[0].items[0]).toMatchObject({
      output: receipt.output,
      authorUID: "author",
      sourceContext: "canonical-provenance",
    })
    expect(after.pages.map((page) => page.nextCursor)).toEqual([
      "view-cursor",
      "older-view-cursor",
    ])
    expect(after.pageParams).toBe(before.pageParams)
    expect(after.pages[0].items[1]).toBe(imported)
    expect(after.pages[1].items[0]).toBe(unrelated)
    expect(JSON.stringify(before)).toBe(snapshot)
  })
  it.each([
    {
      name: "canonical before pending",
      ids: ["canonical", "pending"],
      contexts: ["canonical-context", "pending-context"],
      receipt: "stream-context",
      expected: "canonical-context",
    },
    {
      name: "pending before canonical on another page",
      ids: ["pending", "canonical"],
      contexts: ["pending-context", "canonical-context"],
      receipt: "stream-context",
      expected: "canonical-context",
    },
    {
      name: "later canonical duplicate has provenance",
      ids: ["pending", "canonical", "canonical"],
      contexts: ["pending-context", "", "canonical-context"],
      receipt: "stream-context",
      expected: "canonical-context",
    },
    {
      name: "only pending provenance is not canonical",
      ids: ["pending"],
      contexts: ["pending-context"],
      receipt: "stream-context",
      expected: "stream-context",
    },
    {
      name: "empty canonical context falls back to receipt",
      ids: ["canonical"],
      contexts: [""],
      receipt: "stream-context",
      expected: "stream-context",
    },
    {
      name: "empty receipt retains canonical context",
      ids: ["canonical"],
      contexts: ["canonical-context"],
      receipt: "",
      expected: "canonical-context",
    },
  ])(
    "keeps canonical provenance while adopting live receipt output: $name",
    ({ ids, contexts, receipt, expected }) => {
      const before = data(
        ids.map((id, index) => ({
          items: [mem(id, { sourceContext: contexts[index] })],
          nextCursor: "cursor-" + index,
        }))
      )
      const source = JSON.stringify(before)
      const confirmed = mem("canonical", {
        sourceContext: receipt,
        output: [{ type: "text", content: "Completed live answer" }],
      })
      const result = reconcileConfirmedPair(before, "pending", confirmed)
      const pairs = result.pages.flatMap((page) => page.items)
      expect(pairs).toHaveLength(1)
      expect(pairs[0].id).toBe("canonical")
      expect(pairs[0].sourceContext).toBe(expected)
      expect(pairs[0].output).toEqual(confirmed.output)
      expect(result.pages.map((page) => page.nextCursor)).toEqual(
        before.pages.map((page) => page.nextCursor)
      )
      expect(result.pageParams).toBe(before.pageParams)
      expect(JSON.stringify(before)).toBe(source)
    }
  )
  it("preserves an authoritative canonical row against a frozen retired snapshot across pages", () => {
    const canonical = mem("canonical", {
      output: [{ type: "text", content: "Beginning and complete answer" }],
      sourceContext: "server-context",
      metadata: { serverProof: "canonical" },
    })
    const pending = mem("pending", {
      output: [{ type: "text", content: "Beginning" }],
    })
    const unrelated = mem("imported", { source: "chat:groupme:group" })
    const before = data([
      { items: [pending, unrelated], nextCursor: "head-cursor" },
      { items: [canonical, mem("canonical")], nextCursor: "older-cursor" },
    ])
    const snapshot = JSON.stringify(before)
    const after = reconcileConfirmedPair(
      before,
      "pending",
      { ...pending, id: "canonical" },
      { preserveCanonical: true }
    )
    expect(
      after.pages.flatMap((page) => page.items).map((message) => message.id)
    ).toEqual(["canonical", "imported"])
    expect(after.pages[0].items[0]).toBe(canonical)
    expect(after.pages[0].items[1]).toBe(unrelated)
    expect(after.pages.map((page) => page.nextCursor)).toEqual([
      "head-cursor",
      "older-cursor",
    ])
    expect(after.pageParams).toBe(before.pageParams)
    expect(JSON.stringify(before)).toBe(snapshot)
  })
  it("replaces only canonical output when causal stream evidence is newer", () => {
    const canonical = mem("canonical", {
      output: [{ type: "text", content: "Earlier partial" }],
      source: "inference:ditto-code",
      sourceContext: "canonical-provenance",
      authorUID: "canonical-author",
      metadata: { serverProof: true },
    })
    const before = data([
      { items: [mem("pending"), canonical], nextCursor: "independent-cursor" },
    ])
    const output = [{ type: "text" as const, content: "Later complete stream" }]
    const result = reconcileConfirmedPair(before, "pending", mem("canonical"), {
      preserveCanonical: true,
      canonicalBody: { output },
    })
    expect(result.pages[0].items).toEqual([{ ...canonical, output }])
    expect(result.pages[0].items[0].metadata).toBe(canonical.metadata)
    expect(result.pages[0].items[0].timestamp).toBe(canonical.timestamp)
    expect(result.pages[0].nextCursor).toBe("independent-cursor")
    expect(result.pageParams).toBe(before.pageParams)
  })
  it("adds the known pair to an empty existing view without importing a different view's history", () => {
    const receipt = mem("canonical", {
      output: [{ type: "text", content: "Confirmed answer" }],
    })
    expect(reconcileConfirmedPair(undefined, "pending", receipt)).toEqual({
      pages: [{ items: [receipt], nextCursor: "" }],
      pageParams: [""],
    })
    const before = data([
      { items: [mem("other-private")], nextCursor: "private-cursor" },
    ])
    const after = reconcileConfirmedPair(before, "pending", receipt)
    expect(after.pages[0]).toEqual({
      items: [receipt, before.pages[0].items[0]],
      nextCursor: "private-cursor",
    })
  })
})

describe("retired receipt placement", () => {
  it.each(["preceding", "following", "successor"])(
    "inserts only the absent row using an exact %s anchor",
    (anchor) => {
      const newer = mem("newer", { metadata: { proof: "preserve" } })
      const older = mem("older")
      const confirmed = mem("confirmed")
      const original = data([
        { items: [newer], nextCursor: "cursor-1" },
        { items: [older], nextCursor: "cursor-2" },
      ])
      const before = JSON.stringify(original)
      const result = reconcileConfirmedPair(original, "pending", confirmed, {
        insertion: {
          sourceOrder:
            anchor === "preceding"
              ? ["newer", "pending"]
              : anchor === "following"
                ? ["pending", "older"]
                : ["pending"],
          newerIDs: new Set(anchor === "successor" ? ["newer"] : []),
        },
      })
      expect(
        result.pages.flatMap((page) => page.items).map((row) => row.id)
      ).toEqual(["newer", "confirmed", "older"])
      expect(result.pages[0].items[0]).toBe(newer)
      expect(result.pages[1].items.at(-1)).toBe(older)
      expect(result.pageParams).toBe(original.pageParams)
      expect(result.pages.map((page) => page.nextCursor)).toEqual([
        "cursor-1",
        "cursor-2",
      ])
      expect(JSON.stringify(original)).toBe(before)
    }
  )
  it("keeps an existing canonical row in its selected page position", () => {
    const canonical = mem("confirmed", { metadata: { proof: "canonical" } })
    const original = data([
      { items: [mem("newer")], nextCursor: "cursor-1" },
      { items: [canonical, mem("older")], nextCursor: "cursor-2" },
    ])
    const result = reconcileConfirmedPair(
      original,
      "pending",
      mem("confirmed"),
      {
        preserveCanonical: true,
        insertion: { sourceOrder: ["pending", "newer"], newerIDs: new Set() },
      }
    )
    expect(
      result.pages.flatMap((page) => page.items).map((row) => row.id)
    ).toEqual(["newer", "confirmed", "older"])
    expect(result.pages[1].items[0]).toBe(canonical)
  })
})

describe("preserved canonical duplicate provenance", () => {
  const context = (model: string) =>
    JSON.stringify({ v: 1, kind: "chat", model })
  const cases = [
    {
      name: "missing first context",
      first: undefined,
      later: context("later canonical"),
      expected: context("later canonical"),
    },
    {
      name: "blank first context",
      first: "",
      later: context("later canonical"),
      expected: context("later canonical"),
    },
    {
      name: "existing first context",
      first: context("first canonical"),
      later: context("later canonical"),
      expected: context("first canonical"),
    },
    {
      name: "no canonical context",
      first: undefined,
      later: undefined,
      expected: undefined,
    },
  ]
  it.each(
    cases.flatMap((item) => [false, true].map((body) => ({ ...item, body })))
  )(
    "fills only missing exact canonical context ($name, body override=$body)",
    ({ first, later, expected, body }) => {
      const canonical = mem("canonical", {
        sourceContext: first,
        output: [{ type: "text", content: "Canonical body" }],
        metadata: { proof: "canonical" },
        authorUID: "canonical-author",
        timestamp: new Date(123),
      })
      const original = data([
        {
          items: [
            mem("pending", { sourceContext: context("pending") }),
            mem("newer"),
            canonical,
          ],
          nextCursor: "cursor-1",
        },
        {
          items: [mem("canonical", { sourceContext: later }), mem("older")],
          nextCursor: "cursor-2",
        },
      ])
      const before = JSON.stringify(original)
      const confirmed = mem("canonical", {
        sourceContext: context("receipt"),
        output: [{ type: "text", content: "Proven stream body" }],
        metadata: { proof: "receipt" },
        authorUID: "receipt-author",
      })
      const result = reconcileConfirmedPair(original, "pending", confirmed, {
        preserveCanonical: true,
        ...(body ? { canonicalBody: { output: confirmed.output } } : {}),
      })
      const rows = result.pages.flatMap((page) => page.items)
      expect(rows.map((row) => row.id)).toEqual(["canonical", "newer", "older"])
      const actual = rows[0]
      expect(actual.sourceContext).toBe(expected)
      expect(actual.output).toBe(body ? confirmed.output : canonical.output)
      expect(actual.metadata).toBe(canonical.metadata)
      expect(actual.authorUID).toBe(canonical.authorUID)
      expect(actual.timestamp).toBe(canonical.timestamp)
      if (!body && first === expected) expect(actual).toBe(canonical)
      expect(result.pageParams).toBe(original.pageParams)
      expect(result.pages.map((page) => page.nextCursor)).toEqual([
        "cursor-1",
        "cursor-2",
      ])
      expect(JSON.stringify(original)).toBe(before)
    }
  )
})

describe("commandRowIndex", () => {
  const row = (id: string, at: number) => ({ id, timestamp: new Date(at) })
  // Newest first, as the feed holds them.
  const items = [row("pair-3", 300), row("pair-2", 200), row("pair-1", 100)]

  it("puts a row directly behind the turn known to follow it", () => {
    expect(
      commandRowIndex(items, row("remote-a", 900), ["remote-b", "pair-2"], true)
    ).toBe(2)
  })

  it("never passes a saved pair without a known next turn", () => {
    expect(commandRowIndex(items, row("remote-a", 1), undefined, false)).toBe(0)
  })

  it("falls back to time when the next turn was deleted", () => {
    expect(
      commandRowIndex(items, row("remote-a", 150), ["pair-gone"], true)
    ).toBe(2)
  })

  it("waits for an older page that holds the row's place", () => {
    const stopped = row("remote-a", 50)
    expect(commandRowIndex(items, stopped, ["pair-0"], true)).toBe(-1)
    expect(commandRowIndex(items, stopped, ["pair-0"], false)).toBe(3)
  })
})
