import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { recordHomeTurn } from "./homeTurns"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeadersForUser: (...args: unknown[]) => mocks.fetch(...args),
}))

const input = () => ({
  user: { uid: "u" } as User,
  backendURL: "https://api.test",
  turnId: "turn-1",
  question: "What needs me?",
  answer: "Two things.",
  record: {
    plan: { message: "Two things.", filter: null, panels: [] },
    requests: [],
    dataRecipes: [],
  },
  graphId: "",
})

beforeEach(() => mocks.fetch.mockReset())

describe("recordHomeTurn (DITTO-3053)", () => {
  it("posts the turn with its card to Main", async () => {
    mocks.fetch.mockResolvedValue(new Response("{}", { status: 200 }))
    expect(await recordHomeTurn(input())).toBe(true)
    const [, url, init] = mocks.fetch.mock.calls[0]
    expect(url).toBe("https://api.test/api/v5/home/turns")
    expect(init.keepalive).toBe(true)
    expect(JSON.parse(init.body)).toEqual({
      turnId: "turn-1",
      question: "What needs me?",
      answer: "Two things.",
      card: { kind: "home_panels", data: input().record },
      graphId: "",
    })
  })

  it("sends a record too large for keepalive as an ordinary request", async () => {
    mocks.fetch.mockResolvedValue(new Response("{}", { status: 200 }))
    const big = { ...input(), answer: "é".repeat(40_000) }
    expect(await recordHomeTurn(big)).toBe(true)
    expect(mocks.fetch.mock.calls[0][2].keepalive).toBe(false)
  })

  it("counts any success as recorded, whatever the body says", async () => {
    mocks.fetch.mockResolvedValue(new Response("not json", { status: 200 }))
    expect(await recordHomeTurn(input())).toBe(true)
  })

  it("resolves false, never rejects, when the server refuses", async () => {
    const body = new ReadableStream({
      start: (controller) => controller.error(new Error("connection reset")),
    })
    mocks.fetch.mockResolvedValue(new Response(body, { status: 409 }))
    await expect(recordHomeTurn(input())).resolves.toBe(false)
  })
})
