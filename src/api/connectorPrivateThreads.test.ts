import { beforeEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import {
  createConnectorPrivateThread,
  getConnectorPrivateThread,
  listConnectorPrivateThreads,
} from "./connectorPrivateThreads"

const fetchForUser = vi.hoisted(() => vi.fn())
const fetchAmbient = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: fetchAmbient,
  fetchWithDittoHeadersForUser: fetchForUser,
}))

beforeEach(() => {
  fetchForUser.mockReset()
  fetchAmbient.mockReset()
})

it("restores a private thread under the captured principal and preserves its anchor", async () => {
  const principal = { uid: "owner" } as User
  const signal = new AbortController().signal
  fetchForUser.mockResolvedValue(
    new Response(
      JSON.stringify({
        id: "private/id",
        connectorSessionId: "channel/a",
        anchorMessageId: "anchor",
        anchorSentAt: "2026-10-28T12:00:00Z",
        createdAt: "2026-10-28T12:01:00Z",
      }),
      { status: 200 }
    )
  )
  const result = await getConnectorPrivateThread(
    principal,
    "private/id",
    signal
  )
  expect(result.ok?.connectorSessionId).toBe("channel/a")
  expect(result.ok?.anchorMessageId).toBe("anchor")
  const [user, url, init] = fetchForUser.mock.calls[0]
  expect(user).toBe(principal)
  expect(url("owner")).toContain("/users/owner/private-threads/private%2Fid")
  expect(init.signal).toBe(signal)
  expect(fetchAmbient).not.toHaveBeenCalled()
})

it("creates a private thread under the captured account with the original retry key and anchor", async () => {
  const principal = { uid: "owner" } as User
  fetchForUser.mockResolvedValue(
    new Response(
      JSON.stringify({
        id: "private-id",
        connectorSessionId: "channel/a",
        anchorMessageId: "anchor-id",
        createdAt: "2026-10-28T12:00:00Z",
      }),
      { status: 201 }
    )
  )
  const result = await createConnectorPrivateThread(
    principal,
    "channel/a",
    "retry-id",
    "anchor-id"
  )
  expect(result.err).toBeUndefined()
  expect(result.ok?.id).toBe("private-id")
  expect(fetchForUser).toHaveBeenCalledOnce()
  const [user, url, init] = fetchForUser.mock.calls[0]
  expect(user).toBe(principal)
  expect(url("owner")).toContain(
    "/users/owner/connector-threads/channel%2Fa/private-threads"
  )
  expect(init.method).toBe("POST")
  expect(JSON.parse(init.body)).toEqual({
    clientRequestId: "retry-id",
    anchorMessageId: "anchor-id",
  })
  expect(fetchAmbient).not.toHaveBeenCalled()
})

it("lists one page with the captured principal, encoded cursor and abort signal", async () => {
  const principal = { uid: "owner" } as User
  const signal = new AbortController().signal
  fetchForUser.mockResolvedValue(
    new Response(
      JSON.stringify({ threads: [], hasMore: false, nextCursor: "" }),
      { status: 200 }
    )
  )
  const result = await listConnectorPrivateThreads(
    principal,
    "group",
    "a/b+",
    signal
  )
  expect(result.ok?.threads).toEqual([])
  const [user, url, init] = fetchForUser.mock.calls[0]
  expect(user).toBe(principal)
  expect(url("owner")).toContain("/private-threads?cursor=a%2Fb%2B")
  expect(init.signal).toBe(signal)
  expect(fetchAmbient).not.toHaveBeenCalled()
})
