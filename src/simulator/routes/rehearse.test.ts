import { describe, expect, it } from "vitest"
import {
  RehearsalBacktestSchema,
  RehearsalContactsSchema,
  RehearsalResultSchema,
} from "@/api/rehearse"
import { simulatorConnectorThreadMessages } from "../mockChatState"
import { REHEARSAL_SIM_SESSION, rehearseRoutes } from "./rehearse"

const call = (method: string, path: string, body: Record<string, unknown>) => {
  const r = rehearseRoutes.find(
    (x) => x.method === method && x.pattern === path
  )
  if (!r) throw new Error(`no route ${method} ${path}`)
  return r.handler({
    params: {},
    query: new URLSearchParams(),
    body,
    method,
    path,
  }) as { status: number; body: unknown }
}

const citesOf = (p: {
  reaction: { cites: string[] }
  followUps: { cites: string[] }[]
  worries: { cites: string[] }[]
  rewrite: { cites: string[] }
}) => [
  ...p.reaction.cites,
  ...p.followUps.flatMap((f) => f.cites),
  ...p.worries.flatMap((w) => w.cites),
  ...p.rewrite.cites,
]

describe("rehearsal simulator routes", () => {
  it("serves Dana's thread in the native connector view", () => {
    expect(
      simulatorConnectorThreadMessages.get(REHEARSAL_SIM_SESSION)?.length
    ).toBeGreaterThan(10)
  })

  it("lists contacts in the wire shape", () => {
    const res = call("GET", "/api/v5/rehearse/contacts", {})
    const parsed = RehearsalContactsSchema.parse(res.body)
    expect(parsed.contacts.some((c) => !c.memorySaving)).toBe(true)
  })

  it("reacts to the draft and cites only evidence it returns", () => {
    const hype = RehearsalResultSchema.parse(
      call("POST", "/api/v5/rehearse", {
        sessionId: REHEARSAL_SIM_SESSION,
        draft: "Hi Dana! Our growth is incredible and we're crushing it.",
      }).body
    )
    expect(hype.prediction.reaction.temperature).toBe("tense")
    const ids = new Set(hype.evidence.map((e) => e.id))
    for (const id of citesOf(hype.prediction)) expect(ids.has(id)).toBe(true)

    const tidy = RehearsalResultSchema.parse(
      call("POST", "/api/v5/rehearse", {
        sessionId: REHEARSAL_SIM_SESSION,
        draft:
          "Retention first: the March cohort holds 71% after 8 weeks. Runway is 13 months.",
      }).body
    )
    expect(tidy.prediction.reaction.temperature).toBe("warm")
    expect(tidy.prediction.followUps.length).toBeLessThanOrEqual(3)
  })

  it("refuses memory-off chats with the backend's code", () => {
    const res = call("POST", "/api/v5/rehearse", {
      sessionId: "external:telegram-sim-2",
      draft: "hello",
    })
    expect(res.status).toBe(409)
    expect((res.body as { code: string }).code).toBe("rehearse_memory_off")
  })

  it("backtests cite only messages from before the replayed one", () => {
    let skip = 0
    let hasMore = true
    while (hasMore) {
      const test = RehearsalBacktestSchema.parse(
        call("POST", "/api/v5/rehearse/backtest", {
          sessionId: REHEARSAL_SIM_SESSION,
          skip,
        }).body
      )
      const sentAt = Date.parse(test.sentAt)
      for (const e of test.evidence)
        expect(Date.parse(e.at)).toBeLessThan(sentAt)
      for (const a of test.actual)
        expect(Date.parse(a.at)).toBeGreaterThan(sentAt)
      hasMore = test.hasMore
      skip++
    }
    expect(skip).toBe(3)
  })
})
