import { describe, expect, it } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import type { Memory } from "@/types/memory"
import {
  rememberMessageRenderKey,
  resetMessageRenderKeys,
} from "./messageRenderKeys"
import { buildChatTimeline, shouldToastFailedMessage } from "./chatTimeline"

const memory = (id: string, timestamp: string): Memory => ({
  id,
  timestamp: new Date(timestamp),
})

const failed = (
  id: string,
  createdAt: string,
  failedAt = createdAt,
  updatedAt = failedAt
): ChatSocketEvent => ({
  type: "message",
  id,
  messageID: id,
  status: "failed",
  authorUID: "user-1",
  content: `prompt ${id}`,
  createdAt,
  updatedAt,
  failedAt,
  topic: "",
  eventID: "",
  clientMessageID: "",
  streamID: "",
  graphID: "",
  threadID: "",
  seq: 0,
  sequence: 0,
  agentID: "main",
  agentTitle: "",
  role: "user",
  metadata: {},
  error: "saved for retry",
})

const homeStart = (id: string, timestamp: string): Memory => ({
  ...memory(id, timestamp),
  metadata: { conversationStart: "home" },
})

describe("buildChatTimeline conversation starts", () => {
  it("draws a divider directly above a pair that began a new conversation", () => {
    const timeline = buildChatTimeline(
      [
        memory("pair-old", "2026-09-01T10:00:00Z"),
        homeStart("pair-home", "2026-09-03T15:14:00Z"),
        memory("pair-reply", "2026-09-03T15:20:00Z"),
      ],
      []
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:pair-old",
      "conversation-start:pair-home",
      "memory:pair-home",
      "memory:pair-reply",
    ])
    const divider = timeline[1]
    expect(divider.kind).toBe("conversation-start")
    if (divider.kind !== "conversation-start") return
    expect(divider.start).toBe("home")
    expect(divider.pairId).toBe("pair-home")
    expect(divider.at.toISOString()).toBe("2026-09-03T15:14:00.000Z")
  })

  it("leaves a conversation that opens the thread undivided", () => {
    const timeline = buildChatTimeline(
      [homeStart("pair-first", "2026-09-03T15:14:00Z")],
      []
    )

    expect(timeline.map((entry) => entry.key)).toEqual(["memory:pair-first"])
  })

  it("divides the top of the loaded window when older messages exist", () => {
    const timeline = buildChatTimeline(
      [homeStart("pair-first-loaded", "2026-09-03T15:14:00Z")],
      [],
      { hasEarlierMessages: true }
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "conversation-start:pair-first-loaded",
      "memory:pair-first-loaded",
    ])
  })

  it("ignores metadata that is not a known start", () => {
    const timeline = buildChatTimeline(
      [
        memory("pair-old", "2026-09-01T10:00:00Z"),
        {
          ...memory("pair-agent", "2026-09-02T10:00:00Z"),
          metadata: { conversationStart: "elsewhere", run: 7 },
        },
      ],
      []
    )

    expect(timeline.map((entry) => entry.kind)).toEqual(["memory", "memory"])
  })

  it("follows an optimistic row through its id swap", () => {
    const before = buildChatTimeline(
      [
        memory("pair-old", "2026-09-01T10:00:00Z"),
        homeStart("pending-1", "2026-09-03T15:14:00Z"),
      ],
      []
    )
    const after = buildChatTimeline(
      [
        memory("pair-old", "2026-09-01T10:00:00Z"),
        homeStart("pair-durable", "2026-09-03T15:14:00Z"),
      ],
      []
    )

    expect(before[1].key).toBe("conversation-start:pending-1")
    expect(after[1].key).toBe("conversation-start:pair-durable")
  })

  it("gives the divider a real date for a feed restored from the saved cache", () => {
    // The persisted cache is JSON: a restored pair's timestamp is the string
    // it was saved as. The divider formats its date, so a string there took
    // the whole feed down.
    const restored = {
      ...homeStart("pair-home", "2026-09-03T15:14:00Z"),
      timestamp: "2026-09-03T15:14:00.000Z",
    } as unknown as Memory

    const timeline = buildChatTimeline(
      [memory("pair-old", "2026-09-01T10:00:00Z"), restored],
      []
    )

    const divider = timeline[1]
    if (divider.kind !== "conversation-start") throw new Error("no divider")
    expect(divider.at).toBeInstanceOf(Date)
    expect(divider.at.toISOString()).toBe("2026-09-03T15:14:00.000Z")
  })
})

describe("buildChatTimeline day dividers", () => {
  // Local-time constructors keep these independent of the runner's timezone.
  const local = (day: number, hour: number) =>
    new Date(2026, 8, day, hour).toISOString()
  const keys = (messages: Memory[], hasEarlierMessages = false) =>
    buildChatTimeline(messages, [], {
      dayDividers: true,
      hasEarlierMessages,
    }).map((entry) => entry.key)

  it("leaves a chat held within one day undivided", () => {
    expect(
      keys([memory("a", local(29, 9)), memory("b", local(29, 17))])
    ).toEqual(["memory:a", "memory:b"])
  })

  it("marks the first row of every day once the chat spans several", () => {
    expect(
      keys([
        memory("a", local(28, 22)),
        memory("b", local(29, 9)),
        memory("c", local(29, 17)),
        memory("d", local(30, 8)),
      ])
    ).toEqual([
      "day:2026-09-28",
      "memory:a",
      "day:2026-09-29",
      "memory:b",
      "memory:c",
      "day:2026-09-30",
      "memory:d",
    ])
  })

  it("lets a new-conversation marker stand in for the day it opens", () => {
    expect(
      keys([memory("a", local(28, 22)), homeStart("b", local(29, 9))])
    ).toEqual([
      "day:2026-09-28",
      "memory:a",
      "conversation-start:b",
      "memory:b",
    ])
  })

  it("keeps a day's key when older rows of that day load above it", () => {
    const loaded = keys([memory("b", local(29, 17)), memory("c", local(30, 8))])
    const older = keys([
      memory("a", local(29, 9)),
      memory("b", local(29, 17)),
      memory("c", local(30, 8)),
    ])
    expect(loaded[0]).toBe("day:2026-09-29")
    expect(older.slice(0, 2)).toEqual(["day:2026-09-29", "memory:a"])
  })

  it("is off unless asked for", () => {
    expect(
      buildChatTimeline(
        [memory("a", local(28, 22)), memory("b", local(29, 9))],
        []
      ).map((entry) => entry.key)
    ).toEqual(["memory:a", "memory:b"])
  })
})

describe("buildChatTimeline", () => {
  it("shows a failed turn once, as its Retry card, not also as the live error row (#2845)", () => {
    const timeline = buildChatTimeline(
      [
        memory("pair-earlier", "2026-09-01T10:00:00Z"),
        memory("remote-turn-1", "2026-09-01T10:05:00Z"),
        memory("remote-turn-2", "2026-09-01T10:06:00Z"),
      ],
      [failed("turn-1", "2026-09-01T10:05:00Z")]
    )
    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:pair-earlier",
      "memory:remote-turn-1",
      "memory:remote-turn-2",
    ])
  })

  it("keeps a weeks-old failed prompt between the conversations around it", () => {
    const timeline = buildChatTimeline(
      [
        memory("completed-old", "2026-08-01T10:00:00.000Z"),
        memory("completed-new", "2026-08-25T10:00:00.000Z"),
      ],
      [failed("failed-middle", "2026-08-08T10:00:00.000Z")]
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:completed-old",
      "memory:remote-failed-middle",
      "memory:completed-new",
    ])
  })

  it("uses createdAt even when a historical failure was updated recently", () => {
    const timeline = buildChatTimeline(
      [memory("yesterday", "2026-08-25T10:00:00.000Z")],
      [
        failed(
          "old-failure",
          "2026-08-01T10:00:00.000Z",
          "2026-08-01T10:00:03.000Z",
          "2026-08-26T10:00:00.000Z"
        ),
      ]
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:remote-old-failure",
      "memory:yesterday",
    ])
  })
})

describe("shouldToastFailedMessage", () => {
  const now = Date.parse("2026-08-26T12:00:00.000Z")

  it("toasts a failure that just happened", () => {
    expect(
      shouldToastFailedMessage(
        failed("fresh", "2026-08-26T11:59:30.000Z", "2026-08-26T11:59:30.000Z"),
        "user-1",
        now
      )
    ).toBe(true)
  })

  it("toasts when retrying an old prompt fails again now", () => {
    expect(
      shouldToastFailedMessage(
        failed(
          "retried",
          "2026-08-01T10:00:00.000Z",
          "2026-08-26T11:59:30.000Z",
          "2026-08-26T11:59:30.000Z"
        ),
        "user-1",
        now
      )
    ).toBe(true)
  })

  it("silently restores a historical failure during replay", () => {
    expect(
      shouldToastFailedMessage(
        failed("historical", "2026-08-01T10:00:00.000Z"),
        "user-1",
        now
      )
    ).toBe(false)
  })

  it("does not infer a failure transition from updatedAt", () => {
    expect(
      shouldToastFailedMessage(
        {
          ...failed(
            "missing-failed-at",
            "2026-08-01T10:00:00.000Z",
            "",
            "2026-08-26T11:59:30.000Z"
          ),
        },
        "user-1",
        now
      )
    ).toBe(false)
  })

  it("never toasts another user's failed prompt", () => {
    expect(
      shouldToastFailedMessage(
        { ...failed("peer", "2026-08-26T11:59:30.000Z"), authorUID: "peer" },
        "user-1",
        now
      )
    ).toBe(false)
  })
})

// DITTO-2108: one row per turn, through every phase and rename.
describe("buildChatTimeline turn rows", () => {
  it("keeps a turn's row key when it fails: the Retry card takes over the streamed row", () => {
    const live = buildChatTimeline(
      [memory("remote-turn-7", "2026-09-01T10:05:00Z")],
      []
    )
    const failedTurn = buildChatTimeline(
      [memory("remote-turn-7", "2026-09-01T10:05:00Z")],
      [failed("turn-7", "2026-09-01T10:05:00Z")]
    )
    expect(failedTurn.map((entry) => entry.kind)).toEqual(["failed"])
    expect(failedTurn[0]!.key).toBe(live[0]!.key)
  })

  it("keeps a command turn's key from remote-<turn> to its saved pair", () => {
    try {
      const before = buildChatTimeline(
        [memory("remote-turn-8", "2026-09-01T10:05:00Z")],
        []
      )
      rememberMessageRenderKey("pair-8", "remote-turn-8")
      const after = buildChatTimeline(
        [memory("pair-8", "2026-09-01T10:05:00Z")],
        []
      )
      expect(after[0]!.key).toBe(before[0]!.key)
    } finally {
      resetMessageRenderKeys()
    }
  })

  it("keeps the Retry card when the failed turn's live row was already renamed to a saved pair", () => {
    try {
      rememberMessageRenderKey("pair-10", "remote-turn-10")
      const timeline = buildChatTimeline(
        [memory("pair-10", "2026-09-01T10:05:00Z")],
        [failed("turn-10", "2026-09-01T10:05:00Z")]
      )
      expect(timeline.map((entry) => entry.kind)).toEqual(["failed"])
      expect(timeline[0]!.key).toBe("memory:remote-turn-10")
    } finally {
      resetMessageRenderKeys()
    }
  })

  it("keeps a stopped turn above the saved turn after it when this device's clock is ahead", () => {
    const timeline = buildChatTimeline(
      [
        memory("pair-1", "2026-09-01T10:00:00Z"),
        memory("remote-stopped", "2026-09-01T10:09:00Z"),
        memory("pair-2", "2026-09-01T10:05:00Z"),
        memory("remote-live", "2026-09-01T10:10:00Z"),
      ],
      []
    )
    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:pair-1",
      "memory:remote-stopped",
      "memory:pair-2",
      "memory:remote-live",
    ])
  })

  it("draws one row when two copies of a turn share a key", () => {
    try {
      rememberMessageRenderKey("pair-9", "remote-turn-9")
      const timeline = buildChatTimeline(
        [
          memory("remote-turn-9", "2026-09-01T10:05:00Z"),
          memory("pair-9", "2026-09-01T10:05:01Z"),
        ],
        []
      )
      expect(timeline.map((entry) => entry.key)).toEqual([
        "memory:remote-turn-9",
      ])
      // The row shows the saved pair, not the synthetic copy.
      expect(
        timeline[0]!.kind === "memory" ? timeline[0]!.message.id : ""
      ).toBe("pair-9")
    } finally {
      resetMessageRenderKeys()
    }
  })

  it("deduplicates a sending-* row with its renamed saved pair", () => {
    try {
      rememberMessageRenderKey("pair-11", "sending-cmid-11")
      const timeline = buildChatTimeline(
        [
          memory("sending-cmid-11", "2026-09-01T10:05:00Z"),
          memory("pair-11", "2026-09-01T10:05:05Z"),
        ],
        []
      )
      expect(timeline.map((entry) => entry.key)).toEqual([
        "memory:sending-cmid-11",
      ])
      expect(
        timeline[0]!.kind === "memory" ? timeline[0]!.message.id : ""
      ).toBe("pair-11")
    } finally {
      resetMessageRenderKeys()
    }
  })

  it("never jumps a queued user message above an earlier pair whose server timestamp is later", () => {
    const timeline = buildChatTimeline(
      [
        memory("pair-a", "2026-11-28T01:49:00Z"),
        memory("remote-b", "2026-11-28T01:40:00Z"),
      ],
      []
    )
    expect(timeline.map((entry) => entry.key)).toEqual([
      "memory:pair-a",
      "memory:remote-b",
    ])
  })

  it("keeps causal order across a multi-turn queue and does not emit backwards day dividers across midnight", () => {
    const pairDay = new Date(2026, 10, 28, 0, 0, 5).toISOString()
    const queuedPrevDay = new Date(2026, 10, 27, 23, 59, 55).toISOString()
    const earlierDay = new Date(2026, 10, 27, 23, 50, 0).toISOString()

    const timeline = buildChatTimeline(
      [
        memory("pair-a", earlierDay),
        memory("pair-b", pairDay),
        memory("remote-c", queuedPrevDay),
      ],
      [],
      { dayDividers: true }
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "day:2026-11-27",
      "memory:pair-a",
      "day:2026-11-28",
      "memory:pair-b",
      "memory:remote-c",
    ])
  })

  it("places folded-thread pills consistently when a queued turn is clamped across midnight", () => {
    const earlierDay = new Date(2026, 10, 27, 23, 40, 0).toISOString()
    const pairDay = new Date(2026, 10, 28, 0, 5, 0).toISOString()
    const queuedPrevDay = new Date(2026, 10, 27, 23, 50, 0).toISOString()
    const pillBetween = new Date(2026, 10, 27, 23, 55, 0)
    const pillAfter = new Date(2026, 10, 28, 0, 10, 0)

    const timeline = buildChatTimeline(
      [
        memory("pair-a", earlierDay),
        memory("pair-b", pairDay),
        homeStart("remote-c", queuedPrevDay),
      ],
      [],
      {
        dayDividers: true,
        foldedThreads: [
          { threadId: "between", title: "Between", at: pillBetween },
          { threadId: "after", title: "After", at: pillAfter },
        ],
      }
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "day:2026-11-27",
      "memory:pair-a",
      "folded-thread:between",
      "day:2026-11-28",
      "memory:pair-b",
      "conversation-start:remote-c",
      "memory:remote-c",
      "folded-thread:after",
    ])
  })

  it("clamps timestamps only for synthetic turns and preserves raw calendar days for saved pairs", () => {
    const nov28 = new Date(2026, 10, 28, 0, 1, 0).toISOString()
    const nov27 = new Date(2026, 10, 27, 23, 59, 0).toISOString()

    const timeline = buildChatTimeline(
      [memory("pair-nov28", nov28), memory("pair-nov27", nov27)],
      [],
      { dayDividers: true }
    )

    expect(timeline.map((entry) => entry.key)).toEqual([
      "day:2026-11-27",
      "memory:pair-nov27",
      "day:2026-11-28",
      "memory:pair-nov28",
    ])
  })
})

describe("buildChatTimeline folded threads", () => {
  const pill = (threadId: string, at: string) => ({
    threadId,
    title: `Chat ${threadId}`,
    at: new Date(at),
  })
  const keys = (entries: ReturnType<typeof buildChatTimeline>) =>
    entries.map((entry) => entry.key)

  it("places each chat between the messages it happened between", () => {
    const timeline = buildChatTimeline(
      [
        memory("a", "2026-10-01T09:00:00Z"),
        memory("b", "2026-10-01T11:00:00Z"),
        memory("c", "2026-10-01T13:00:00Z"),
      ],
      [],
      {
        foldedThreads: [
          pill("lisbon", "2026-10-01T10:00:00Z"),
          pill("taxes", "2026-10-01T12:30:00Z"),
        ],
      }
    )
    expect(keys(timeline)).toEqual([
      "memory:a",
      "folded-thread:lisbon",
      "memory:b",
      "folded-thread:taxes",
      "memory:c",
    ])
  })

  it("puts chats older than the whole history at the top and newer ones at the end", () => {
    const timeline = buildChatTimeline(
      [memory("a", "2026-10-02T09:00:00Z")],
      [],
      {
        foldedThreads: [
          pill("old", "2026-09-01T09:00:00Z"),
          pill("new", "2026-10-03T09:00:00Z"),
        ],
      }
    )
    expect(keys(timeline)).toEqual([
      "folded-thread:old",
      "memory:a",
      "folded-thread:new",
    ])
  })

  it("holds back a chat older than the loaded window until older messages load", () => {
    const timeline = buildChatTimeline(
      [memory("a", "2026-10-02T09:00:00Z")],
      [],
      {
        hasEarlierMessages: true,
        foldedThreads: [pill("old", "2026-09-01T09:00:00Z")],
      }
    )
    expect(keys(timeline)).toEqual(["memory:a"])
  })

  it("draws every chat in an empty main chat", () => {
    const timeline = buildChatTimeline([], [], {
      foldedThreads: [
        pill("one", "2026-09-01T09:00:00Z"),
        pill("two", "2026-09-02T09:00:00Z"),
      ],
    })
    expect(keys(timeline)).toEqual(["folded-thread:one", "folded-thread:two"])
  })

  it("keeps a conversation divider attached to the pair it introduces", () => {
    const timeline = buildChatTimeline(
      [
        memory("a", "2026-10-01T09:00:00Z"),
        homeStart("b", "2026-10-01T11:00:00Z"),
      ],
      [],
      { foldedThreads: [pill("mid", "2026-10-01T10:00:00Z")] }
    )
    expect(keys(timeline)).toEqual([
      "memory:a",
      "folded-thread:mid",
      "conversation-start:b",
      "memory:b",
    ])
  })

  it("marks a new day above a chat that began on it", () => {
    const timeline = buildChatTimeline(
      [memory("a", "2026-10-01T12:00:00Z")],
      [],
      {
        dayDividers: true,
        foldedThreads: [pill("next", "2026-10-05T12:00:00Z")],
      }
    )
    expect(timeline.map((entry) => entry.kind)).toEqual([
      "day",
      "memory",
      "day",
      "folded-thread",
    ])
  })
})

it("omits old completion receipts without hiding approvals, replies or ordinary messages", () => {
  const receipt: Memory = {
    ...memory("receipt", "2026-12-18"),
    source: "notification",
    agentSaved: true,
    input: [
      {
        type: "text",
        content:
          "**Daily — Completed**\n\nReport\n[View run details](/settings/recipes?r=a&run=b)",
      },
    ],
  }
  const kept: Memory[] = [
    {
      ...receipt,
      id: "approval",
      input: [
        {
          type: "text",
          content: receipt.input![0].content.replace(
            "Completed",
            "Waiting for your approval"
          ),
        },
      ],
    },
    { ...receipt, id: "mine", source: "chat" },
    { ...receipt, id: "reply", output: [{ type: "text", content: "reply" }] },
  ]
  expect(buildChatTimeline([receipt, ...kept], [])).toEqual(
    buildChatTimeline(kept, [])
  )
  expect(buildChatTimeline([receipt], [])).toEqual([])
})

it.each(["Completed", "Nothing to do", "Nothing new to report"])(
  "shows a %s report posted after routine receipts stopped",
  (heading) => {
    const report: Memory = {
      ...memory("report", "2026-12-31T10:00:00Z"),
      source: "notification",
      agentSaved: true,
      input: [
        {
          type: "text",
          content: `**Daily — ${heading}**\n\nReport\n\n[View run details](/settings/recipes?r=a&run=b)`,
        },
      ],
    }
    expect(buildChatTimeline([report], []).map((entry) => entry.kind)).toEqual([
      "memory",
    ])
  }
)
