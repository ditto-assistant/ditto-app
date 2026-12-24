import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"

const fetcher = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: fetcher }))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => "https://api.test" }))
import { streamPromptSuggestion } from "./promptSuggestions"

const user = { uid: "request-owner" } as User
const request = {
  mode: "autocomplete" as const,
  agentId: "thread",
  prefix: "Draft",
}
const response = (body: string, split = 1) => {
  const bytes = new TextEncoder().encode(body)
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += split)
          controller.enqueue(bytes.slice(i, i + split))
        controller.close()
      },
    }),
    { headers: { "content-type": "text/event-stream" } }
  )
}

beforeEach(() => fetcher.mockReset())

describe("prompt suggestion SSE", () => {
  it("streams UTF-8 deltas across byte boundaries and ignores content after done", async () => {
    fetcher.mockResolvedValue(
      response(
        'event: delta\r\ndata: {"text":" a café"}\r\n\r\nevent: delta\ndata: {"text":" plan"}\n\nevent: done\ndata: {}\n\nevent: delta\ndata: {"text":" stale"}\n\n'
      )
    )
    const delta = vi.fn()
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        delta
      )
    ).toBe(true)
    expect(delta.mock.calls.map(([text]) => text).join("")).toBe(" a café plan")
    expect(fetcher.mock.calls[0][0]).toBe(user)
    expect(JSON.parse(fetcher.mock.calls[0][2].body)).toEqual(request)
  })

  it("requires a terminal event rather than adopting a truncated suggestion", async () => {
    fetcher.mockResolvedValue(
      response('event: delta\ndata: {"text":" a plan"}\n\n')
    )
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        vi.fn()
      )
    ).toBe(false)
  })

  it("does not reuse the previous event type on an untyped SSE event", async () => {
    fetcher.mockResolvedValue(
      response(
        'event: delta\ndata: {"text":" a plan"}\n\ndata: {"text":" wrong"}\n\nevent: done\ndata: {}\n\n'
      )
    )
    const delta = vi.fn()
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        delta
      )
    ).toBe(true)
    expect(delta).toHaveBeenCalledExactlyOnceWith(" a plan")
  })

  it.each([
    "event: error\ndata: {}\n\n",
    "event: delta\ndata: invalid\n\n",
    'event: delta\ndata: {"text":23}\n\n',
  ])("silently rejects invalid or failed streams: %s", async (body) => {
    fetcher.mockResolvedValue(response(body))
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        vi.fn()
      )
    ).toBe(false)
  })

  it("does not accept an HTML fallback or a disabled endpoint", async () => {
    fetcher.mockResolvedValue(
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      })
    )
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        vi.fn()
      )
    ).toBe(false)
    fetcher.mockResolvedValue(new Response("", { status: 404 }))
    expect(
      await streamPromptSuggestion(
        user,
        request,
        new AbortController().signal,
        vi.fn()
      )
    ).toBe(false)
  })
})
