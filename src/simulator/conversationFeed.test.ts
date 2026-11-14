/**
 * The offline v5 feed against the documented contract (backend
 * docs/conversation-feed-api.md, DITTO-2802): every cap, marker, cursor and
 * error code, at the 20,000- and 50,000-part sizes the backend's own tests
 * use. Each cap assertion has a control showing the same fixture exceeds the
 * cap without the budget, so a cap that stopped being applied would fail here.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { ContentV2, Memory } from "@/types/memory"
import {
  activityPage,
  assembleFeedPage,
  bumpSimulatorPairRevision,
  FEED_BUDGETS,
  feedTurn,
  goEncodedLength,
  partRead,
  partsPage,
  recallFor,
  resetSimulatorPairRevisions,
  utf8Length,
} from "./conversationFeed"
import { handleSimulatorRoutes } from "./routes"
import {
  addSimulatorConversation,
  listSimulatorConversations,
} from "./mockChatState"
import {
  LARGE_SPACE_20K_SCENARIO,
  LARGE_SPACE_SPECS,
  largeSpaceFixture,
  largeSpaceSessionId,
} from "./scenarios/largeSpace"

const KiB = 1024
const text = (content: string): ContentV2 => ({ type: "text", content })
const call = (id: string, name: string, args = "{}"): ContentV2 => ({
  type: "tool_call",
  content: "",
  toolCall: { id, name, args },
})
const result = (id: string, output: string): ContentV2 => ({
  type: "tool_result",
  content: "",
  toolCallResponse: { id, output },
})
const RESULT_BODY = "ok: synthetic result with <tags> & escapes   ".repeat(20)

let seq = 0
const memory = (output: ContentV2[], extra: Partial<Memory> = {}): Memory => ({
  id: `feed-test-${++seq}`,
  timestamp: new Date("2026-11-14T00:00:00Z"),
  input: [text("Do the thing")],
  output,
  ...extra,
})

/** A legacy Router-shaped turn: `pairs` call/result pairs, then the answer. */
function giant(pairs: number, extra: Partial<Memory> = {}): Memory {
  const output: ContentV2[] = []
  for (let i = 0; i < pairs; i++)
    output.push(
      call(
        `c${i}`,
        ["Read", "Bash", "Grep"][i % 3]!,
        JSON.stringify({ step: i })
      ),
      result(`c${i}`, `${RESULT_BODY}${i}`)
    )
  output.push(text("Done. Tests pass."))
  return memory(output, extra)
}

const route = (path: string) => {
  const reply = handleSimulatorRoutes(path, "GET", undefined)
  if (!reply) throw new Error(`no simulator route for ${path}`)
  return reply as { status: number; body: Record<string, unknown> }
}

afterEach(() => resetSimulatorPairRevisions())

describe("feed caps at 20k and 50k parts", () => {
  for (const parts of [20_000, 50_000]) {
    const pairs = Math.floor((parts - 1) / 2)
    const turn = giant(pairs)
    it(
      `${parts} parts: one turn under 160 KiB, every hidden part counted`,
      { timeout: 60_000 },
      () => {
        // Control: the v2 shape of the same pair is far over every cap.
        expect(goEncodedLength(turn)).toBeGreaterThan(FEED_BUDGETS.pageMaxBytes)
        const projected = feedTurn(turn)
        expect(goEncodedLength(projected)).toBeLessThan(160 * KiB)
        expect(projected.output.map((part) => part.index)).toEqual([
          turn.output!.length - 1,
        ])
        expect(projected.outputStats).toEqual({
          total: turn.output!.length,
          hidden: turn.output!.length - 1,
        })
        expect(projected.activity).toMatchObject({
          total: pairs,
          toolCallCount: pairs,
          toolResultCount: pairs,
          answerStart: turn.output!.length - 1,
          failedToolCount: 0,
          pendingToolCallCount: 0,
          toolNames: ["Read", "Bash", "Grep"],
          lastToolName: ["Read", "Bash", "Grep"][(pairs - 1) % 3],
        })
      }
    )

    it(
      `${parts} parts: a page of five stays under the 512 KiB hard cap`,
      { timeout: 60_000 },
      () => {
        const page = assembleFeedPage(
          Array.from({ length: 5 }, () => turn),
          undefined,
          0,
          true
        )
        expect(page.items).toHaveLength(5)
        expect(goEncodedLength(page)).toBeLessThanOrEqual(
          FEED_BUDGETS.pageMaxBytes
        )
        expect(page.nextCursor).toBe("5")
      }
    )

    it(
      `${parts} parts: /activity and /parts pages stay within their caps`,
      { timeout: 60_000 },
      () => {
        const activity = activityPage(turn, "", "1", { limit: 50 })
        expect(activity.items).toHaveLength(50)
        expect(activity.total).toBe(pairs)
        expect(goEncodedLength(activity)).toBeLessThanOrEqual(
          FEED_BUDGETS.pageMaxBytes
        )
        // /parts serves visible parts, so the giant turn's page is small; a
        // turn of large visible cards is what reaches the page budget.
        const cards: ContentV2[] = Array.from({ length: 48 }, (_, i) =>
          result(
            `card${i}`,
            JSON.stringify({ kind: "metric_card", i, rows: "r".repeat(20_000) })
          )
        )
        cards.push(text("All cards."))
        const heavy = memory(cards)
        // Control: unbudgeted, these visible parts are far over the cap.
        expect(goEncodedLength(cards)).toBeGreaterThan(
          FEED_BUDGETS.partsPageBytes * 3
        )
        const expanded = partsPage(heavy, "output", undefined, 48)
        expect(goEncodedLength(expanded)).toBeLessThanOrEqual(
          FEED_BUDGETS.partsPageBytes
        )
        expect(expanded.more?.count).toBeGreaterThan(0)
        expect(expanded.parts.at(-1)!.index).toBe(48)
      }
    )
  }
})

describe("visible parts and markers", () => {
  it("a plain turn sends everything and no activity", () => {
    const projected = feedTurn(memory([text("Hello there")]))
    expect(projected.output).toEqual([
      { type: "text", content: "Hello there", index: 0 },
    ])
    expect(projected.activity).toBeUndefined()
    expect(projected.outputStats).toEqual({ total: 1, hidden: 0 })
  })

  it("an answerless turn sends no parts but summarizes its tools", () => {
    const projected = feedTurn(memory([call("a", "Bash"), result("a", "ok")]))
    expect(projected.output).toEqual([])
    expect(projected.outputStats).toEqual({ total: 2, hidden: 2 })
    expect(projected.activity).toMatchObject({ total: 1, toolCallCount: 1 })
  })

  it("a long answer is a 16 KiB prefix marked truncated, cut on a code point", () => {
    const body = `${"é".repeat(9000)}🙂${"x".repeat(100_000)}`
    const projected = feedTurn(memory([text(body)]))
    const part = projected.output[0]!
    expect(part.truncated).toEqual({
      field: "content",
      shownBytes: utf8Length(part.content),
      totalBytes: utf8Length(body),
    })
    expect(goEncodedLength(part.content) - 2).toBeLessThanOrEqual(
      FEED_BUDGETS.textPrefixBytes
    )
    expect(body.startsWith(part.content)).toBe(true)
  })

  it("a card whose call is hidden carries the call's name and index", () => {
    const card = JSON.stringify({ kind: "workflow_card", title: "Weekly" })
    const projected = feedTurn(
      memory([
        call("w", "create_workflow"),
        result("w", card),
        text("Here it is."),
      ])
    )
    expect(projected.output).toEqual([
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "w", output: card },
        index: 1,
        callName: "create_workflow",
        callIndex: 0,
      },
      { type: "text", content: "Here it is.", index: 2 },
    ])
    expect(projected.outputStats.hidden).toBe(1)
  })

  it("a card over the inline budget is deferred with an upper bound on its size", () => {
    const card = JSON.stringify({ kind: "view", rows: "r".repeat(40_000) })
    const projected = feedTurn(
      memory([call("v", "show_table"), result("v", card), text("Done")])
    )
    const part = projected.output[0]!
    expect(part.deferred!.bytes).toBeGreaterThanOrEqual(goEncodedLength(card))
    expect(part.toolCallResponse).toEqual({ id: "v", output: "" })
    expect(part.callName).toBe("show_table")
  })

  it("visible parts past the per-side cap become `more`, latest kept", () => {
    const output: ContentV2[] = []
    for (let i = 0; i < 60; i++)
      output.push(result(`r${i}`, JSON.stringify({ kind: "metric_card", i })))
    output.push(text("All sixty."))
    const projected = feedTurn(memory(output))
    expect(projected.output).toHaveLength(FEED_BUDGETS.maxPartsPerSide)
    expect(projected.output.at(-1)!.index).toBe(60)
    const more = projected.outputStats.more!
    expect(more).toEqual({ before: 13, count: 13 })
    const earlier = partsPage(memory(output), "output", more.before, 48)
    expect(earlier.parts.map((part) => part.index)).toEqual(
      Array.from({ length: 13 }, (_, i) => i)
    )
    expect(earlier.more).toBeUndefined()
  })

  it("a Router turn of an internal kind lists nothing until expanded", () => {
    const turn = memory([text("A short title")], {
      sourceContext: JSON.stringify({ v: 1, kind: "title", sessionId: "s" }),
    })
    const projected = feedTurn(turn)
    expect(projected.input).toEqual([])
    expect(projected.output).toEqual([])
    expect(projected.inputStats).toEqual({ total: 1, hidden: 1 })
    expect(partsPage(turn, "output", undefined, 24).parts).toHaveLength(1)
  })

  it("a Router tool_round that contains the previous round supersedes it", () => {
    const context = JSON.stringify({
      v: 1,
      kind: "tool_round",
      sessionId: "s1",
    })
    const older = memory([call("a", "Read"), result("a", "x")], {
      sourceContext: context,
    })
    const newer = memory(
      [
        call("a", "Read"),
        result("a", "x"),
        call("b", "Bash"),
        result("b", "y"),
        text("Done"),
      ],
      { sourceContext: context }
    )
    // Newest first, as the store pages them; the older row is the look-ahead.
    const page = assembleFeedPage([newer], older, 0, true)
    expect(page.items[0]!.inference).toEqual({
      supersedesOutputOf: older.id,
      hidePrompt: true,
    })
  })

  it("recall bounds previews and keeps the total", () => {
    const seedMemories = Array.from({ length: 60 }, (_, i) => ({
      pairID: `p${i}`,
      preview: "m".repeat(500),
    }))
    const recall = recallFor(memory([text("hi")], { seedMemories }))
    expect(recall.total).toBe(60)
    expect(recall.memories).toHaveLength(FEED_BUDGETS.maxRecallMemories)
    expect((recall.memories[0] as { preview: string }).preview).toHaveLength(
      200
    )
  })
})

describe("one part, chunked", () => {
  it("a 2 MB result reads back exactly in chunks under 512 KiB", () => {
    const body = `${"<&>".repeat(200_000)}${"ü".repeat(300_000)}`
    const turn = memory([call("z", "Read"), result("z", body), text("ok")])
    // Control: unchunked, this one part alone exceeds the response cap.
    expect(goEncodedLength(body)).toBeGreaterThan(
      FEED_BUDGETS.partResponseBytes
    )
    let offset = 0
    let rebuilt = ""
    let reads = 0
    for (;;) {
      const read = partRead(turn, "output", 1, offset)
      reads++
      expect(goEncodedLength(read)).toBeLessThanOrEqual(
        FEED_BUDGETS.partResponseBytes
      )
      expect(read.body.field).toBe("toolCallResponse.output")
      expect(read.body.totalBytes).toBe(utf8Length(body))
      rebuilt += read.part.toolCallResponse!.output
      if (read.body.nextOffset === undefined) break
      expect(read.body.nextOffset).toBe(offset + read.body.length)
      offset = read.body.nextOffset
    }
    expect(rebuilt).toBe(body)
    expect(reads).toBeGreaterThan(2)
  })

  it("a tool call comes with its results; a large one is deferred", () => {
    const turn = memory([
      call("q", "Read", '{"path":"a"}'),
      result("q", "small"),
      result("q", "big".repeat(20_000)),
      text("ok"),
    ])
    const read = partRead(turn, "output", 0, 0)
    expect(read.part.toolCall!.args).toBe('{"path":"a"}')
    expect(read.results!.map((part) => [part.index, !!part.deferred])).toEqual([
      [1, false],
      [2, true],
    ])
  })
})

describe("routes: cursors, revisions and errors", () => {
  const uid = "sim-user"
  let session = ""
  beforeAll(() => {
    largeSpaceFixture(LARGE_SPACE_20K_SCENARIO)
    session = largeSpaceSessionId(
      LARGE_SPACE_SPECS[LARGE_SPACE_20K_SCENARIO],
      1,
      0
    )
  })

  it("a v2 cursor continues the v5 feed and the reverse", () => {
    const v5 = route(
      `/api/v5/users/${uid}/conversations?session_id=${session}&limit=5`
    )
    expect(v5.status).toBe(200)
    const v2Next = listSimulatorConversations(
      session,
      new URLSearchParams({ limit: "5", cursor: String(v5.body.nextCursor) })
    )
    const v5Next = route(
      `/api/v5/users/${uid}/conversations?session_id=${session}&limit=5&cursor=${v5.body.nextCursor}`
    )
    expect(
      (v5Next.body.items as { id: string }[]).map((item) => item.id)
    ).toEqual(v2Next.items.map((item) => item.id))
    const v2First = listSimulatorConversations(
      session,
      new URLSearchParams({ limit: "5" })
    )
    const fromV2 = route(
      `/api/v5/users/${uid}/conversations?session_id=${session}&limit=5&cursor=${v2First.nextCursor}`
    )
    expect(
      (fromV2.body.items as { id: string }[]).map((item) => item.id)
    ).toEqual(v2Next.items.map((item) => item.id))
    // The bounded page is far smaller than the v2 page it replaces.
    expect(goEncodedLength(v5.body)).toBeLessThan(goEncodedLength(v2First) / 4)
  })

  it("rejects invalid options with the documented codes", () => {
    const code = (path: string) => [route(path).status, route(path).body.code]
    const feed = `/api/v5/users/${uid}/conversations?session_id=${session}`
    expect(code(`${feed}&limit=0`)).toEqual([400, "conversation_feed_invalid"])
    expect(code(`${feed}&limit=21`)).toEqual([400, "conversation_feed_invalid"])
    expect(code(`${feed}&cursor=not-a-cursor`)).toEqual([
      400,
      "conversation_feed_invalid",
    ])
    expect(code(`${feed}&cursor=99999999`)).toEqual([
      400,
      "conversation_feed_invalid",
    ])
    expect(code(`${feed}&kg=`)).toEqual([400, "conversation_feed_invalid"])
    expect(code(`${feed}&kg=a&graph=b`)).toEqual([
      400,
      "conversation_feed_invalid",
    ])
    expect(code(`${feed}&excludeConnectorBatches=yes`)).toEqual([
      400,
      "conversation_feed_connector_scope",
    ])
    const pair = (route(`${feed}&limit=1`).body.items as { id: string }[])[0]!
      .id
    const base = `/api/v5/users/${uid}/conversations/${pair}`
    expect(code(`${base}/parts/999999`)).toEqual([
      404,
      "conversation_not_found",
    ])
    expect(code(`${base}/parts/x`)).toEqual([400, "conversation_part_invalid"])
    expect(code(`${base}/parts?side=sideways`)).toEqual([
      400,
      "conversation_part_invalid",
    ])
    expect(code(`${base}/parts?limit=49`)).toEqual([
      400,
      "conversation_part_invalid",
    ])
    expect(
      code(`/api/v5/users/${uid}/conversations/no-such-pair/parts`)
    ).toEqual([404, "conversation_not_found"])
    expect(code(`${base}/activity?limit=51`)).toEqual([400, "activity_invalid"])
    expect(code(`${base}/activity?cursor=@@@`)).toEqual([
      400,
      "activity_invalid",
    ])
  })

  it("an offset inside a code point is 400", () => {
    const turn = memory([text("é".repeat(10)), text("end")])
    expect(() => partRead(turn, "output", 0, 1)).toThrowError(
      expect.objectContaining({
        status: 400,
        code: "conversation_part_invalid",
      })
    )
    expect(partRead(turn, "output", 0, 2).part.content).toBe("é".repeat(9))
  })

  it("a stale revision is 409 conversation_changed; a stale cursor 409 activity_changed", () => {
    const feed = route(
      `/api/v5/users/${uid}/conversations?session_id=${session}&limit=1`
    )
    const item = (feed.body.items as { id: string; revision: string }[])[0]!
    const base = `/api/v5/users/${uid}/conversations/${item.id}`
    expect(route(`${base}/parts/1?revision=${item.revision}`).status).toBe(200)
    const first = route(`${base}/activity?limit=2`)
    expect(first.body.nextCursor).toBeTruthy()
    bumpSimulatorPairRevision(item.id)
    const changed = route(`${base}/parts/1?revision=${item.revision}`)
    expect([changed.status, changed.body.code]).toEqual([
      409,
      "conversation_changed",
    ])
    const stale = route(
      `${base}/activity?limit=2&cursor=${first.body.nextCursor}`
    )
    expect([stale.status, stale.body.code]).toEqual([409, "activity_changed"])
    // The feed now carries the new revision, which reads accept.
    const fresh = route(
      `/api/v5/users/${uid}/conversations?session_id=${session}&limit=1`
    )
    const revision = (fresh.body.items as { revision: string }[])[0]!.revision
    expect(revision).not.toBe(item.revision)
    expect(route(`${base}/parts/1?revision=${revision}`).status).toBe(200)
  })
})

describe("image body field", () => {
  it("chunks the field with more UTF-8 bytes, as Go's len() ranks them", () => {
    // 200k emoji: 400k UTF-16 units but 800k UTF-8 bytes; the output is 450k
    // ASCII. UTF-16 length would pick the output and drop the larger content.
    const content = "\u{1F600}".repeat(200_000)
    const output = "a".repeat(450_000)
    const mem = memory([
      {
        type: "tool_result_image",
        content,
        toolCallResponse: { id: "img", output },
      } as ContentV2,
    ])
    expect(partRead(mem, "output", 0, 0).body.field).toBe("content")
  })
})

describe("connector-private feed", () => {
  it("drops imported connector batches before paging, like the backend filter", () => {
    const session = "external:feed-test-connector-private"
    const make = (id: string, source?: string) => {
      const saved = addSimulatorConversation(
        session,
        [{ type: "text", content: id }],
        `reply ${id}`,
        id
      )
      saved.source = source
    }
    // Stored newest first, so add oldest first.
    make("cp-1")
    make("cp-batch-1", "chat:telegram:group")
    make("cp-2", "connector_private")
    make("cp-batch-2", "chat:slack:channel")
    make("cp-3")
    const read = (cursor: string, exclude: boolean) =>
      route(
        `/api/v5/users/u/conversations?limit=1&session_id=${encodeURIComponent(session)}` +
          (exclude ? "&excludeConnectorBatches=true" : "") +
          (cursor ? `&cursor=${cursor}` : "")
      )
    const walk = (exclude: boolean) => {
      const ids: string[] = []
      let cursor = ""
      for (let guard = 0; guard < 10; guard++) {
        const page = read(cursor, exclude)
        expect(page.status).toBe(200)
        ids.push(
          ...(page.body.items as { id: string }[]).map((item) => item.id)
        )
        cursor = (page.body.nextCursor as string | undefined) ?? ""
        if (!cursor) break
      }
      return ids
    }
    expect(walk(true)).toEqual(["cp-3", "cp-2", "cp-1"])
    expect(walk(false)).toEqual([
      "cp-3",
      "cp-batch-2",
      "cp-2",
      "cp-batch-1",
      "cp-1",
    ])
  })
})
