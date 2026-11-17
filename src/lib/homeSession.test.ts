import { beforeEach, describe, expect, it } from "vitest"
import type { HomeDataset } from "@/lib/homeDataRequests"
import type { HomePanelsResult } from "@/lib/homePanels"
import {
  HOME_SESSION_TTL_MS,
  HOME_SESSIONS_PER_USER,
  HOME_TURN_LIMIT,
  HOME_TURN_VIEW_MAX_BYTES,
  homeSessionKey,
  homeTurnView,
  parseHomeSession,
  pruneHomeSessions,
  readHomeSession,
  restoreHomeTurnView,
  serializeHomeSession,
  writeHomeSession,
} from "./homeSession"

const BACKEND = "https://api.example.test"
const NOW = Date.parse("2026-11-08T21:15:00Z")
const scope = (uid: string, kg = "") => JSON.stringify([uid, kg])

const calendar: HomeDataset = {
  id: "dataset:calendar",
  requestId: "calendar",
  kind: "calendar",
  status: "ready",
  scope: "personal_account",
  scopeKey: "synthetic",
  fetchedAt: "2026-11-08T21:00:00Z",
  from: "2026-11-08T00:00:00Z",
  to: "2026-11-15T00:00:00Z",
  timezone: "America/Toronto",
  accountId: "owned",
  calendarId: "primary",
  accountLabel: "Personal",
  calendarLabel: "Work",
  complete: true,
  truncated: false,
  request: {
    id: "calendar",
    kind: "calendar",
    from: "2026-11-08T00:00:00Z",
    to: "2026-11-15T00:00:00Z",
    timezone: "America/Toronto",
  },
  events: [
    {
      id: "private-event",
      title: "Private dentist appointment",
      startAt: "2026-11-09T15:00:00Z",
      endAt: "2026-11-09T16:00:00Z",
      allDay: false,
      status: "confirmed",
    },
  ],
}

const result = (): HomePanelsResult => ({
  message: "PONG1608",
  filter: null,
  panels: [
    {
      id: "home-answer",
      title: "Ditto",
      layout: "brief",
      body: "PONG1608",
      sourceIds: [],
    },
    {
      id: "week",
      title: "This week",
      layout: "calendar",
      sourceIds: [calendar.id],
    },
  ],
  datasets: [calendar],
  requests: [calendar.request],
  memorySearch: {
    query: "garden plans",
    sources: [
      {
        id: "memory:m1",
        kind: "memory",
        title: "Garden",
        excerpt: "Private memory text",
      },
    ],
    memories: [],
  },
})

const messages = [
  {
    id: "u1",
    role: "user" as const,
    content: "QA usability 1608 ping, reply PONG1608",
  },
  { id: "a1", role: "assistant" as const, content: "PONG1608" },
]

describe("Home session store", () => {
  beforeEach(() => localStorage.clear())

  it("round-trips the question and answer", () => {
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    const restored = parseHomeSession(raw, {
      backend: BACKEND,
      now: NOW + 1000,
    })
    expect(restored?.messages).toEqual(messages)
    expect(restored?.result?.message).toBe("PONG1608")
    expect(restored?.result?.panels.map((panel) => panel.id)).toEqual([
      "home-answer",
      "week",
    ])
    expect(restored?.interrupted).toBeNull()
  })

  it("stores recipes for evidence, never the fetched private rows", () => {
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })!
    expect(raw).not.toContain("Private dentist appointment")
    expect(raw).not.toContain("Private memory text")
    const restored = parseHomeSession(raw, { backend: BACKEND, now: NOW })!
    // Datasets come back empty, with what to fetch again under the same id.
    expect(restored.result?.datasets).toEqual([])
    expect(restored.dataRecipes).toEqual([
      { sourceId: calendar.id, request: calendar.request },
    ])
    expect(restored.memoryRecipe).toEqual({ query: "garden plans" })
  })

  it("keeps a question that was still being answered as interrupted", () => {
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages: [],
      result: null,
      pending: "Make me a catch-up brief",
    })
    expect(
      parseHomeSession(raw, { backend: BACKEND, now: NOW })?.interrupted
    ).toBe("Make me a catch-up brief")
  })

  it("restores nothing that is expired, from the future, for another backend or malformed", () => {
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    expect(
      parseHomeSession(raw, {
        backend: BACKEND,
        now: NOW + HOME_SESSION_TTL_MS + 1,
      })
    ).toBeNull()
    expect(parseHomeSession(raw, { backend: BACKEND, now: NOW - 1 })).toBeNull()
    expect(
      parseHomeSession(raw, {
        backend: "https://staging.example.test",
        now: NOW,
      })
    ).toBeNull()
    expect(
      parseHomeSession("{not json", { backend: BACKEND, now: NOW })
    ).toBeNull()
    expect(
      parseHomeSession(
        JSON.stringify({
          ...JSON.parse(raw!),
          result: { plan: { message: "<script>x</script>" } },
        }),
        {
          backend: BACKEND,
          now: NOW,
        }
      )
    ).toBeNull()
  })

  it("writes nothing for an empty session and removes the old one", () => {
    expect(
      writeHomeSession(scope("alice"), {
        backend: BACKEND,
        now: NOW,
        messages,
        result: result(),
        pending: null,
      })
    ).toBe(true)
    expect(localStorage.getItem(homeSessionKey(scope("alice")))).not.toBeNull()
    writeHomeSession(scope("alice"), {
      backend: BACKEND,
      now: NOW,
      messages: [],
      result: null,
      pending: null,
    })
    expect(localStorage.getItem(homeSessionKey(scope("alice")))).toBeNull()
  })

  it("is isolated per account and workspace, and prunes other accounts", () => {
    writeHomeSession(scope("alice"), {
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    writeHomeSession(scope("alice", "app_1_alice"), {
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    writeHomeSession(scope("bob"), {
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    localStorage.setItem("ditto:home-session:v1:not-a-scope", "x")
    expect(
      readHomeSession(scope("carol"), { backend: BACKEND, now: NOW })
    ).toBeNull()
    expect(pruneHomeSessions("alice", { now: NOW })).toBe(1)
    expect(localStorage.getItem(homeSessionKey(scope("bob")))).toBeNull()
    expect(
      readHomeSession(scope("alice"), { backend: BACKEND, now: NOW })
    ).not.toBeNull()
    expect(
      readHomeSession(scope("alice", "app_1_alice"), {
        backend: BACKEND,
        now: NOW,
      })
    ).not.toBeNull()
    // A key of an unknown shape is not ours to delete.
    expect(localStorage.getItem("ditto:home-session:v1:not-a-scope")).toBe("x")
  })

  it("keeps a restored answer's recipes when it is written before its evidence returns", () => {
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages,
      result: result(),
      pending: null,
    })
    const restored = parseHomeSession(raw, { backend: BACKEND, now: NOW })!
    // A follow-up is asked while the restored evidence is still loading.
    const rewritten = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages: restored.messages,
      result: restored.result,
      pending: "Make it shorter",
      recipes: {
        dataRecipes: restored.dataRecipes,
        memoryRecipe: restored.memoryRecipe,
      },
    })
    const again = parseHomeSession(rewritten, { backend: BACKEND, now: NOW })!
    expect(again.dataRecipes).toEqual([
      { sourceId: calendar.id, request: calendar.request },
    ])
    expect(again.memoryRecipe).toEqual({ query: "garden plans" })
    expect(again.interrupted).toBe("Make it shorter")
  })

  it("removes this account's expired sessions and bounds how many it keeps", () => {
    const write = (kg: string, at: number) =>
      writeHomeSession(scope("alice", kg), {
        backend: BACKEND,
        now: at,
        messages,
        result: result(),
        pending: null,
      })
    write("old", NOW - HOME_SESSION_TTL_MS - 1)
    write("future", NOW + 60_000)
    for (let index = 0; index < HOME_SESSIONS_PER_USER + 3; index += 1)
      write(`kg-${index}`, NOW - index * 1000)
    // The active context is kept even though it is the oldest fresh one.
    const active = homeSessionKey(
      scope("alice", `kg-${HOME_SESSIONS_PER_USER + 2}`)
    )
    pruneHomeSessions("alice", { keepKey: active, now: NOW })
    const keys = Array.from(
      { length: localStorage.length },
      (_, i) => localStorage.key(i)!
    )
    expect(keys).toHaveLength(HOME_SESSIONS_PER_USER)
    expect(keys).toContain(active)
    expect(keys).not.toContain(homeSessionKey(scope("alice", "old")))
    expect(keys).not.toContain(homeSessionKey(scope("alice", "future")))
    expect(keys).toContain(homeSessionKey(scope("alice", "kg-0")))
  })

  it("round-trips the thread in order, each turn with its own recipes", () => {
    const second: HomePanelsResult = {
      message: "Just the calendar",
      filter: null,
      panels: [
        {
          id: "week",
          title: "This week",
          layout: "calendar",
          sourceIds: [calendar.id],
        },
      ],
      datasets: [calendar],
      requests: [calendar.request],
    }
    const raw = serializeHomeSession({
      backend: BACKEND,
      now: NOW,
      messages,
      turns: [
        { id: "t1", question: "Ping", result: result() },
        { id: "t2", question: "Only the calendar", result: second },
      ],
      pending: null,
    })!
    expect(raw).not.toContain("Private dentist appointment")
    expect(raw).not.toContain("Private memory text")
    const restored = parseHomeSession(raw, { backend: BACKEND, now: NOW })!
    expect(restored.turns.map((turn) => [turn.id, turn.question])).toEqual([
      ["t1", "Ping"],
      ["t2", "Only the calendar"],
    ])
    expect(restored.turns[0].memoryRecipe).toEqual({ query: "garden plans" })
    expect(restored.turns[1].memoryRecipe).toBeNull()
    expect(restored.turns[1].dataRecipes).toEqual([
      { sourceId: calendar.id, request: calendar.request },
    ])
    expect(
      restored.turns.every((turn) => turn.result.datasets.length === 0)
    ).toBe(true)
    // The latest turn still answers the single-result reads.
    expect(restored.result?.message).toBe("Just the calendar")
  })

  it("keeps only the newest turns", () => {
    const turns = Array.from({ length: HOME_TURN_LIMIT + 2 }, (_, index) => ({
      id: `t${index}`,
      question: `Question ${index}`,
      result: result(),
    }))
    const restored = parseHomeSession(
      serializeHomeSession({
        backend: BACKEND,
        now: NOW,
        messages,
        turns,
        pending: null,
      }),
      { backend: BACKEND, now: NOW }
    )!
    expect(restored.turns).toHaveLength(HOME_TURN_LIMIT)
    expect(restored.turns[0].question).toBe("Question 2")
  })

  it("reads a session written before the thread existed", () => {
    const legacy = JSON.stringify({
      version: 1,
      backend: BACKEND,
      savedAt: NOW,
      messages,
      result: {
        plan: { message: "PONG1608", filter: null, panels: [] },
        requests: [],
        dataRecipes: [],
        memoryRecipe: { query: "garden plans" },
      },
      pending: { instruction: "Make it shorter" },
    })
    const restored = parseHomeSession(legacy, { backend: BACKEND, now: NOW })!
    expect(restored.turns).toEqual([
      expect.objectContaining({
        question: "QA usability 1608 ping, reply PONG1608",
        memoryRecipe: { query: "garden plans" },
      }),
    ])
    expect(restored.result?.message).toBe("PONG1608")
    expect(restored.interrupted).toBe("Make it shorter")
    // Pruning still recognises the old shape as this account's session.
    localStorage.setItem(homeSessionKey(scope("alice")), legacy)
    expect(pruneHomeSessions("alice", { now: NOW })).toBe(0)
    expect(localStorage.getItem(homeSessionKey(scope("alice")))).toBe(legacy)
  })
})

describe("Home turn views in the main agent's session (DITTO-2915)", () => {
  const answer: HomePanelsResult = {
    message: "Here is your week.",
    filter: null,
    panels: [
      {
        id: "week",
        title: "Week",
        layout: "brief",
        body: "Standup Monday.",
        sourceIds: [],
      },
    ],
    requests: [],
    datasets: [],
  }

  it("round-trips a view and never stores fetched rows", () => {
    const view = homeTurnView(answer)
    expect(JSON.stringify(view)).not.toContain("datasets")
    const turn = restoreHomeTurnView("t1", "My week", view)
    expect(turn?.result.panels[0].body).toBe("Standup Monday.")
    expect(turn?.result.datasets).toEqual([])
  })

  it("falls back to the answer as a brief card when the view is too large", () => {
    const big = {
      ...answer,
      panels: Array.from({ length: 6 }, (_, index) => ({
        id: `p${index}`,
        title: `Panel ${index}`,
        layout: "brief" as const,
        body: "x".repeat(2_000),
        sourceIds: [],
      })),
    }
    const view = homeTurnView(big)
    expect(
      new TextEncoder().encode(JSON.stringify(view)).length
    ).toBeLessThanOrEqual(HOME_TURN_VIEW_MAX_BYTES)
    const turn = restoreHomeTurnView("t1", "My week", view)
    expect(turn?.result.message).toBe("Here is your week.")
    expect(turn?.result.panels).toHaveLength(1)
  })

  it("restores a turn whose view is missing from its answer text", () => {
    expect(restoreHomeTurnView("t1", "Q", null)).toBeNull()
    const turn = restoreHomeTurnView("t1", "Q", null, "The answer.")
    expect(turn?.result.message).toBe("The answer.")
    expect(turn?.result.panels[0]).toMatchObject({
      layout: "brief",
      body: "The answer.",
    })
  })
})
