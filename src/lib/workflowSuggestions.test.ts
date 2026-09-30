import { QueryClient } from "@tanstack/solid-query"
import { afterEach, describe, expect, it } from "vitest"
import type { WorkflowSuggestion } from "@/api/workflowSuggestions"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import type { Memory } from "@/types/memory"
import {
  applyWorkflowSuggestion,
  clearWorkflowSuggestions,
  detailsRowSaveSource,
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

  it("shows the suggestion only with a source, and hides the Details button only while open", () => {
    const source = saveAsWorkflowSourceFor(own)
    expect(
      workflowSuggestionOffer(undefined, { workflowSuggestion: open })
    ).toBeUndefined()
    expect(workflowSuggestionOffer(source, undefined)).toBeUndefined()

    const offer = workflowSuggestionOffer(source, { workflowSuggestion: open })
    expect(offer?.suggestion).toEqual(open)
    expect(detailsRowSaveSource(source, offer)).toBeUndefined()

    for (const status of ["accepted", "dismissed", "muted"] as const) {
      const answered = workflowSuggestionOffer(source, {
        workflowSuggestion: { ...open, status },
      })
      expect(detailsRowSaveSource(source, answered)).toEqual(source)
    }
    expect(detailsRowSaveSource(source, undefined)).toEqual(source)
  })
})
