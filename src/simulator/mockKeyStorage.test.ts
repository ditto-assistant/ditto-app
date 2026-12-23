import { describe, expect, it } from "vitest"
import { KeyStorageListResponseSchema } from "@/api/keyStorage"
import { fetchDittoAPI } from "./mockFetchDittoAPI"

// Joined at run time so no token-shaped literal sits in the source.
const fakeKey = ["sk", "test", "0000", "1111", "2222"].join("-")

async function keys(
  method: "GET" | "PUT" | "PATCH" | "DELETE",
  body?: unknown
) {
  const r = await fetchDittoAPI(
    "/api/v5/key-storage",
    KeyStorageListResponseSchema,
    { method, ...(body ? { body } : {}) }
  )
  if (!r.ok) throw r.err
  return r.ok.keys
}
const find = (list: Awaited<ReturnType<typeof keys>>, provider: string) =>
  list.find((k) => k.provider === provider && !k.label)

describe("simulator key storage", () => {
  it("saves, disables and deletes a key, and ignores an empty key", async () => {
    let list = await keys("PUT", {
      keys: [{ provider: "openai", key: fakeKey }],
    })
    expect(find(list, "openai")).toMatchObject({
      configured: true,
      enabled: true,
      keyType: "bearer",
    })

    list = await keys("PATCH", {
      keys: [{ provider: "openai", enabled: false }],
    })
    expect(find(list, "openai")?.enabled).toBe(false)

    list = await keys("DELETE", { providers: ["openai"] })
    expect(find(list, "openai")).toBeUndefined()

    list = await keys("PUT", { keys: [{ provider: "groq", key: "  " }] })
    expect(find(list, "groq")).toBeUndefined()
  })

  it("keeps a stored key type when an update omits it", async () => {
    const before = find(await keys("GET"), "claude")
    expect(before?.keyType).toBe("x-api-key")
    const list = await keys("PUT", {
      keys: [{ provider: "claude", key: fakeKey }],
    })
    expect(find(list, "claude")?.keyType).toBe("x-api-key")
  })
})
