import { QueryClient } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { WorkflowSuggestion } from "@/api/workflowSuggestions"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import type { Memory } from "@/types/memory"
import {
  applyWorkflowSuggestion,
  clearWorkflowSuggestions,
  detailsRowSaveSource,
  newestOpenSuggestionPairId,
  saveAsWorkflowSourceFor,
  workflowSuggestionFor,
  workflowSuggestionOffer,
} from "./workflowSuggestions"

const open: WorkflowSuggestion = {
  version: 1,
  status: "open",
  stepCount: 14,
  toolCount: 6,
  integrations: ["github", "gmail"],
  title: "Weekly PR digest",
  signature: "github__list_pull_requests,gmail_send",
}

afterEach(() => clearWorkflowSuggestions())

describe("conversation history", () => {
  it("keeps a pair's metadata, with the typed workflow suggestion", () => {
    const page = ConversationResponseSchema.parse({
      items: [
        {
          id: "pair-1",
          timestamp: "2026-09-30T12:00:00Z",
          metadata: { workflowSuggestion: open, other: "kept" },
        },
        { id: "pair-2", timestamp: "2026-09-30T12:01:00Z", metadata: null },
      ],
    })
    expect(page.items[0].metadata?.workflowSuggestion).toEqual(open)
    expect(page.items[0].metadata?.other).toBe("kept")
    expect(page.items[1].metadata).toBeUndefined()
  })

  it("drops a malformed suggestion without failing the page", () => {
    const page = ConversationResponseSchema.parse({
      items: [
        {
          id: "pair-1",
          timestamp: "2026-09-30T12:00:00Z",
          metadata: { workflowSuggestion: { status: "maybe" } },
        },
      ],
    })
    expect(page.items[0].metadata?.workflowSuggestion).toBeUndefined()
  })
})

describe("applyWorkflowSuggestion", () => {
  const feedKey = ["conversations", "user-1", "", "main"]
  const feed = (items: Memory[]) => ({
    pages: [{ items, nextCursor: "" }],
    pageParams: [""],
  })
  const pair = (id: string, extra: Partial<Memory> = {}): Memory => ({
    id,
    timestamp: new Date("2026-09-30T12:00:00Z"),
    ...extra,
  })

  it("records the suggestion for a pair not yet in the feed", () => {
    applyWorkflowSuggestion(new QueryClient(), {
      pairId: "pair-live",
      suggestion: open,
    })
    expect(workflowSuggestionFor("pair-live")).toEqual(open)
  })

  it("writes it through to the cached pair, keeping other metadata", () => {
    const client = new QueryClient()
    client.setQueryData(
      feedKey,
      feed([pair("pair-0"), pair("pair-1", { metadata: { other: 1 } })])
    )
    applyWorkflowSuggestion(client, { pairId: "pair-1", suggestion: open })
    const items =
      client.getQueryData<ReturnType<typeof feed>>(feedKey)!.pages[0].items
    expect(items[1].metadata).toEqual({ other: 1, workflowSuggestion: open })
    expect(items[0].metadata).toBeUndefined()
  })

  it("wins over the history copy after a status change", () => {
    const muted = { ...open, status: "muted" as const }
    applyWorkflowSuggestion(undefined, { pairId: "pair-1", suggestion: muted })
    expect(
      workflowSuggestionFor("pair-1", { workflowSuggestion: open })?.status
    ).toBe("muted")
  })
})

describe("who is offered it", () => {
  const own = {
    sessionId: "main",
    pairId: "pair-1",
    actorUID: "user-1",
  }

  it("offers a saved turn the viewer wrote", () => {
    expect(saveAsWorkflowSourceFor(own)).toEqual({
      sessionId: "main",
      pairId: "pair-1",
    })
    expect(
      saveAsWorkflowSourceFor({ ...own, authorUID: "user-1" })
    ).toBeDefined()
  })

  it("never offers another member's turn, a placeholder, or a signed-out view", () => {
    expect(
      saveAsWorkflowSourceFor({ ...own, authorUID: "someone-else" })
    ).toBeUndefined()
    expect(
      saveAsWorkflowSourceFor({ ...own, pairId: "pending-123" })
    ).toBeUndefined()
    expect(
      saveAsWorkflowSourceFor({ ...own, actorUID: undefined })
    ).toBeUndefined()
    expect(
      saveAsWorkflowSourceFor({ ...own, sessionId: undefined })
    ).toBeUndefined()
  })

  it("shows the suggestion only with a source, and keeps one save action per turn", () => {
    const source = saveAsWorkflowSourceFor(own)
    expect(
      workflowSuggestionOffer(undefined, { workflowSuggestion: open }, "pair-1")
    ).toBeUndefined()
    expect(workflowSuggestionOffer(source, undefined, "pair-1")).toBeUndefined()

    const offer = workflowSuggestionOffer(
      source,
      { workflowSuggestion: open },
      "pair-1"
    )
    expect(offer?.suggestion).toEqual(open)
    expect(detailsRowSaveSource(source, offer)).toBeUndefined()

    // Answered: the save action stays under the reply, where the offer was,
    // so the Details row (at the top of a long reply) shows none.
    for (const status of ["accepted", "dismissed", "muted"] as const) {
      const answered = workflowSuggestionOffer(
        source,
        { workflowSuggestion: { ...open, status } },
        undefined
      )
      expect(answered?.suggestion.status).toBe(status)
      expect(detailsRowSaveSource(source, answered)).toBeUndefined()
    }
    // No offer at all: the Details row has it.
    expect(detailsRowSaveSource(source, undefined)).toEqual(source)
  })

  it("asks only on the newest open offer in a thread", () => {
    const rows = [
      { id: "pair-1", metadata: { workflowSuggestion: open } },
      { id: "pair-2", metadata: { workflowSuggestion: open } },
      {
        id: "pair-3",
        authorUID: "someone-else",
        metadata: { workflowSuggestion: open },
      },
      { id: "pair-4" },
    ]
    const newest = newestOpenSuggestionPairId(rows, {
      sessionId: "main",
      actorUID: "user-1",
    })
    // pair-3 is another member's turn; pair-4 has no offer.
    expect(newest).toBe("pair-2")
    const older = saveAsWorkflowSourceFor({ ...own, pairId: "pair-1" })
    expect(
      workflowSuggestionOffer(older, { workflowSuggestion: open }, newest)
    ).toBeUndefined()
    // The older turn falls back to its Details-row button.
    expect(detailsRowSaveSource(older, undefined)).toEqual(older)
    // Answering the newest does not make an older one start asking.
    applyWorkflowSuggestion(undefined, {
      pairId: "pair-2",
      suggestion: { ...open, status: "dismissed" },
    })
    expect(
      newestOpenSuggestionPairId(rows, {
        sessionId: "main",
        actorUID: "user-1",
      })
    ).toBeUndefined()
  })
})

describe("an answer survives a quick reload", () => {
  it("keeps the answer from this tab over a stale open copy from history", async () => {
    applyWorkflowSuggestion(undefined, {
      pairId: "pair-9",
      suggestion: { ...open, status: "dismissed" },
    })
    expect(sessionStorage.getItem("ditto.workflowSuggestionAnswers")).toContain(
      "pair-9"
    )
    // A reload: the in-memory record is gone, the persisted cache is stale.
    vi.resetModules()
    const fresh = await import("./workflowSuggestions")
    expect(
      fresh.workflowSuggestionFor("pair-9", { workflowSuggestion: open })
        ?.status
    ).toBe("dismissed")
    expect(
      fresh.workflowSuggestionFor("pair-8", { workflowSuggestion: open })
        ?.status
    ).toBe("open")
  })
})
