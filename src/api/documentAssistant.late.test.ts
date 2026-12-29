import { afterEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { requestDocumentAssistant } from "./documentAssistant"
import { DocumentAssistantValidationError } from "@/lib/documentAssistant"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), parse: vi.fn() }))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://qa.invalid",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: mocks.fetch }))
vi.mock("@/lib/fetchDittoAPI", () => ({ parseDittoErrorResponse: mocks.parse }))
afterEach(() => vi.clearAllMocks())

it.each([200, 503])(
  "preserves response status when oversized stream returns %s",
  async (status) => {
    let sent = false
    mocks.fetch.mockResolvedValue(
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) controller.close()
            else {
              sent = true
              controller.enqueue(new Uint8Array(512001))
            }
          },
        }),
        { status }
      )
    )
    const serverError = new DittoHTTPError(status, "Server unavailable")
    mocks.parse.mockReturnValue(serverError)
    const request = requestDocumentAssistant({
      user: { uid: "qa" } as User,
      prompt: "edit",
      systemPrompt: "system",
      signal: new AbortController().signal,
    })
    if (status === 200) {
      await expect(request).rejects.toEqual(
        new DocumentAssistantValidationError("response_too_large")
      )
      expect(mocks.parse).not.toHaveBeenCalled()
    } else {
      await expect(request).rejects.toBe(serverError)
      expect(mocks.parse).toHaveBeenCalledWith(
        expect.objectContaining({ status }),
        ""
      )
    }
  }
)

it.each([undefined, "gpt-4.1"] as const)(
  "uses the selected stateless model %s without changing the default",
  async (model) => {
    mocks.fetch.mockResolvedValue(new Response("answer"))
    await requestDocumentAssistant({
      user: { uid: "qa" } as User,
      prompt: "question",
      systemPrompt: "system",
      signal: new AbortController().signal,
      model,
    })
    expect(JSON.parse(mocks.fetch.mock.calls[0][2].body).model).toBe(
      model ?? "gpt-4o"
    )
  }
)

it.each([true, undefined])(
  "asks for JSON only when the caller does: %s",
  async (json) => {
    mocks.fetch.mockResolvedValue(new Response("answer"))
    await requestDocumentAssistant({
      user: { uid: "qa" } as User,
      prompt: "question",
      systemPrompt: "system",
      signal: new AbortController().signal,
      json,
    })
    expect(JSON.parse(mocks.fetch.mock.calls[0][2].body).json).toBe(json)
  }
)

it.each([
  ["after some text", ["An answer that"], "response_incomplete"],
  ["before any text", [], undefined],
] as const)(
  "tells an answer that broke off from a lost connection: %s",
  async (_name, pieces, code) => {
    const lost = new TypeError("network error")
    const left = [...pieces]
    mocks.fetch.mockResolvedValue(
      new Response(
        new ReadableStream({
          pull(controller) {
            const piece = left.shift()
            if (piece) controller.enqueue(new TextEncoder().encode(piece))
            else controller.error(lost)
          },
        })
      )
    )
    await expect(
      requestDocumentAssistant({
        user: { uid: "qa" } as User,
        prompt: "question",
        systemPrompt: "system",
        signal: new AbortController().signal,
      })
    ).rejects.toEqual(code ? new DocumentAssistantValidationError(code) : lost)
  }
)

it.each([
  // The sign-in token, fetched before anything is sent, knows of no Stop.
  ["the sign-in", () => new Promise(() => {})],
  [
    "the rest of an answer",
    () => Promise.resolve(new Response(new ReadableStream())),
  ],
])("ends at once when it is stopped while waiting for %s", async (_, wait) => {
  const waiting = Promise.withResolvers<void>()
  mocks.fetch.mockImplementation(() => {
    waiting.resolve()
    return wait()
  })
  const controller = new AbortController()
  const request = requestDocumentAssistant({
    user: { uid: "qa" } as User,
    prompt: "question",
    systemPrompt: "system",
    signal: controller.signal,
  })
  await waiting.promise
  const stopped = new DOMException("Stopped", "AbortError")
  controller.abort(stopped)
  await expect(request).rejects.toBe(stopped)
})
