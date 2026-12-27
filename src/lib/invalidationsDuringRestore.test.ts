import { dehydrate, hydrate, QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "vitest"
import { keepInvalidationsThroughRestore } from "./invalidationsDuringRestore"

const chats = ["conversations", "u1", "", "main"]
const profile = ["user", "u1"]

/** What an earlier visit saved a moment ago. */
function savedCache() {
  const client = new QueryClient()
  const updatedAt = Date.now() - 3000
  client.setQueryData(chats, "saved chats", { updatedAt })
  client.setQueryData(profile, "saved profile", { updatedAt })
  return dehydrate(client)
}
const isStale = (client: QueryClient, key: string[]) =>
  client.getQueryState(key)?.isInvalidated

describe("keepInvalidationsThroughRestore", () => {
  it("marks restored entries that were invalidated before they arrived", () => {
    const client = new QueryClient()
    const restored = keepInvalidationsThroughRestore(client)
    void client.invalidateQueries({ queryKey: ["conversations"] })
    hydrate(client, savedCache())
    expect(isStale(client, chats)).toBe(false)

    restored()

    expect(client.getQueryData(chats)).toBe("saved chats")
    expect(isStale(client, chats)).toBe(true)
    expect(isStale(client, profile)).toBe(false)
  })

  it("applies a request that was limited to mounted queries", () => {
    const client = new QueryClient()
    const restored = keepInvalidationsThroughRestore(client)
    void client.invalidateQueries({
      type: "active",
      predicate: (query) => query.queryKey[0] === "user",
    })
    hydrate(client, savedCache())
    restored()
    expect(isStale(client, profile)).toBe(true)
    expect(isStale(client, chats)).toBe(false)
  })

  it("leaves data loaded after the invalidation alone", () => {
    const client = new QueryClient()
    const restored = keepInvalidationsThroughRestore(client)
    void client.invalidateQueries({ queryKey: chats })
    hydrate(client, savedCache())
    client.setQueryData(chats, "new chats", { updatedAt: Date.now() + 1 })
    restored()
    expect(isStale(client, chats)).toBe(false)
  })

  it("steps aside once the restore has ended", () => {
    const client = new QueryClient()
    const original = client.invalidateQueries
    const restored = keepInvalidationsThroughRestore(client)
    restored()
    expect(client.invalidateQueries).toBe(original)
  })
})
