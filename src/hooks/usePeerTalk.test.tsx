import { describe, expect, it, vi } from "vitest"
import { usePeerTalkAgent } from "./usePeerTalk"

const query = vi.hoisted(() => vi.fn())
vi.mock("@/lib/useDittoQuery", () => ({ useDittoQuery: query }))

describe("usePeerTalkAgent", () => {
  it("asks again every minute for a visitor, not for the owner", () => {
    usePeerTalkAgent(
      () => "@peyton",
      () => "agent_main"
    )
    const { refetchInterval } = query.mock.calls[0]![0]
    const every = (data: unknown) => refetchInterval({ state: { data } })
    expect(every({ agent: { own: false } })).toBe(60_000)
    expect(every({ agent: { own: true } })).toBe(false)
    expect(every(undefined)).toBe(false)
  })
})
