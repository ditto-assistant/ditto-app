import { beforeEach, describe, expect, it, vi } from "vitest"

const fetchAPI = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchAPI }))

import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import { isMessageGone } from "./goneMessage"

const notFound = new DittoBackendError({
  status: 404,
  message: "memory not found",
})
const chatNotFound = new DittoBackendError({
  status: 404,
  message: "This conversation is unavailable.",
  code: "conversation_not_found",
})
const inChat = { kgID: "app_team_owner", sessionID: "thread-a" }

beforeEach(() => {
  fetchAPI.mockReset()
})

describe("isMessageGone", () => {
  it("doesn't ask again for any other failure", async () => {
    expect(await isMessageGone(new TypeError("offline"), "p1", inChat)).toBe(
      false
    )
    expect(
      await isMessageGone(new DittoHTTPError(403, "no"), "p1", inChat)
    ).toBe(false)
    expect(await isMessageGone({ success: true }, "p1", inChat)).toBe(false)
    expect(fetchAPI).not.toHaveBeenCalled()
  })

  it("reads a chat message in its own Space and chat", async () => {
    fetchAPI.mockRejectedValueOnce(chatNotFound)
    expect(await isMessageGone(notFound, "p1", inChat)).toBe(true)
    const url = new URL(fetchAPI.mock.calls[0]![0]("u1"), "https://x.test")
    expect(url.pathname).toBe("/api/v5/users/u1/conversations/p1/parts")
    expect(url.searchParams.get("graph")).toBe("app_team_owner")
    expect(url.searchParams.get("session_id")).toBe("thread-a")
  })

  it.each([
    ["it is still there", () => Promise.resolve({ parts: [] })],
    ["the read fails", () => Promise.reject(new DittoHTTPError(500, "no"))],
    ["the route is missing", () => Promise.reject(notFound)],
  ])("keeps a chat message when %s", async (_name, answer) => {
    fetchAPI.mockImplementationOnce(answer)
    expect(await isMessageGone(notFound, "p1", inChat)).toBe(false)
  })

  it("reads a memory opened on its own past the browser's cache", async () => {
    fetchAPI.mockRejectedValueOnce(notFound)
    expect(await isMessageGone(notFound, "p1", { kgID: "" })).toBe(true)
    expect(fetchAPI.mock.calls[0]![0]("u1")).toBe(
      "/api/v5/users/u1/conversations/p1"
    )
    expect(fetchAPI.mock.calls[0]![2]).toEqual({ cache: "no-store" })
  })
})
