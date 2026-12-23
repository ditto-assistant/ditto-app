import { flush } from "solid-js"
import { QueryClient } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { WorkflowSuggestion } from "@/api/workflowSuggestions"
import { ConversationResponseSchema } from "@/hooks/useConversationHistory"
import type { Memory } from "@/types/memory"
import {
  applyWorkflowSuggestion,
  claimWorkflowSuggestionSeen,
  clearWorkflowSuggestions,
  detailsRowSaveSource,
  markWorkflowSuggestionAsked,
  newestOpenSuggestionPairId,
  releaseWorkflowSuggestionSeen,
  saveAsWorkflowSourceFor,
  turnDidRepeatableWork,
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

afterEach(() => {
  clearWorkflowSuggestions()
  flush()
})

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
    flush()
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
      {
        id: "pair-2",
        authorUID: "someone-else",
        metadata: { workflowSuggestion: open },
      },
      { id: "pair-3", metadata: { workflowSuggestion: open } },
    ]
    const viewer = { sessionId: "main", actorUID: "user-1" }
    const newest = newestOpenSuggestionPairId(rows, viewer)
    // pair-2 is another member's turn; pair-3 is the thread's latest.
    expect(newest).toBe("pair-3")
    const older = saveAsWorkflowSourceFor({ ...own, pairId: "pair-1" })
    expect(
      workflowSuggestionOffer(older, { workflowSuggestion: open }, newest)
    ).toBeUndefined()
    // The older turn keeps its Details-row button; saving from it still
    // answers its offer, once the workflow is created.
    expect(detailsRowSaveSource(older, undefined)).toEqual(older)
    expect(
      detailsRowSaveSource(older, undefined, { workflowSuggestion: open })
    ).toEqual({ ...older, suggested: true })
    // Answering the newest does not make an older one start asking.
    applyWorkflowSuggestion(undefined, {
      pairId: "pair-3",
      suggestion: { ...open, status: "dismissed" },
    })
    expect(newestOpenSuggestionPairId(rows, viewer)).toBeUndefined()
  })

  it("keeps a late offer quiet: it never starts asking under an older turn", () => {
    const viewer = { sessionId: "main", actorUID: "user-1" }
    const late = { id: "pair-1", metadata: { workflowSuggestion: open } }
    // The person already sent another message: a newer row exists.
    expect(
      newestOpenSuggestionPairId([late, { id: "pair-2" }], viewer)
    ).toBeUndefined()
    // …or the next reply is still streaming below it.
    expect(
      newestOpenSuggestionPairId([late], viewer, { newerTurnPending: true })
    ).toBeUndefined()
    // Nothing is added under its turn: the Details-row action stays put.
    const source = saveAsWorkflowSourceFor({ ...own, pairId: "pair-1" })
    expect(
      workflowSuggestionOffer(source, late.metadata, undefined)
    ).toBeUndefined()
    expect(detailsRowSaveSource(source, undefined, late.metadata)).toEqual({
      ...source,
      suggested: true,
    })
    // Under the latest turn, with nothing newer on its way, it asks.
    expect(newestOpenSuggestionPairId([late], viewer)).toBe("pair-1")
  })

  it("keeps asking once it was on screen, even after the next message is sent", () => {
    const viewer = { sessionId: "main", actorUID: "user-1" }
    const rows = [{ id: "pair-1", metadata: { workflowSuggestion: open } }]
    expect(newestOpenSuggestionPairId(rows, viewer)).toBe("pair-1")
    // The chip mounted: taking it away now would move the page.
    markWorkflowSuggestionAsked("pair-1")
    flush()
    expect(
      newestOpenSuggestionPairId(rows, viewer, { newerTurnPending: true })
    ).toBe("pair-1")
    expect(
      newestOpenSuggestionPairId([...rows, { id: "pair-2" }], viewer)
    ).toBe("pair-1")
    // A newer offer under the latest turn replaces it (only the newest asks).
    expect(
      newestOpenSuggestionPairId(
        [...rows, { id: "pair-2", metadata: { workflowSuggestion: open } }],
        viewer
      )
    ).toBe("pair-2")
  })

  it("claims a chip's seen report once, until it is released", () => {
    expect(claimWorkflowSuggestionSeen("pair-1")).toBe(true)
    expect(claimWorkflowSuggestionSeen("pair-1")).toBe(false)
    expect(claimWorkflowSuggestionSeen("pair-2")).toBe(true)
    // The report failed: a later sighting may try again.
    releaseWorkflowSuggestionSeen("pair-1")
    expect(claimWorkflowSuggestionSeen("pair-1")).toBe(true)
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

describe("the Details-row save action follows the work a turn did", () => {
  const source = { sessionId: "s1", pairId: "pair-1" }
  const call = (name: string, id = `call-${name}`) => ({
    type: "tool_call" as const,
    content: "",
    toolCall: { id, name, args: "{}" },
  })
  const text = { type: "text" as const, content: "Hi Nick!" }

  it("is not offered on a turn that did nothing to repeat", () => {
    expect(turnDidRepeatableWork([text])).toBe(false)
    expect(detailsRowSaveSource(source, undefined, undefined, [text])).toBe(
      undefined
    )
  })

  it("is not offered on a turn that only made, showed or looked things up", () => {
    for (const name of [
      "import_skill",
      "create_workflow",
      "show_workflow",
      "update_workflow",
      "search_tools",
      "list_schedules",
    ])
      expect(
        detailsRowSaveSource(source, undefined, undefined, [call(name), text])
      ).toBe(undefined)
  })

  it("is not offered on a turn that only asked a question, under either name", () => {
    for (const name of ["ask_user", "AskUserQuestion"])
      expect(turnDidRepeatableWork([call(name), text])).toBe(false)
  })

  const importReceipt = {
    type: "tool_result" as const,
    content: "",
    toolCallResponse: {
      id: "code:run:import:12",
      originToolName: "import_skill",
      output: "{}",
    },
  }

  it("excludes only the Code Mode call that imported the skill", () => {
    const imported = call("run_code", "run:import")
    expect(turnDidRepeatableWork([imported, importReceipt])).toBe(false)
    expect(turnDidRepeatableWork([imported])).toBe(true)
    for (const other of [call("search_web"), call("run_code", "run")]) {
      expect(
        detailsRowSaveSource(source, undefined, undefined, [
          imported,
          other,
          importReceipt,
        ])
      ).toEqual(source)
    }
  })

  it("is offered on a turn that called a tool worth repeating", () => {
    const output = [call("search_web"), call("show_workflow"), text]
    expect(turnDidRepeatableWork(output)).toBe(true)
    expect(detailsRowSaveSource(source, undefined, undefined, output)).toEqual(
      source
    )
  })

  it("keeps a quiet offer's save action whatever the turn did", () => {
    expect(
      detailsRowSaveSource(source, undefined, { workflowSuggestion: open }, [
        text,
      ])
    ).toEqual({ ...source, suggested: true })
  })
})
