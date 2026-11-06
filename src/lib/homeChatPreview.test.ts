import { describe, expect, it } from "vitest"
import { resolveHomeChatPreview } from "./homeChatPreview"

describe("Home chat preview entry", () => {
  it("keeps an explicit opt-in through sign-in and subsequent reloads", () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value)
      },
      removeItem: (key: string) => {
        values.delete(key)
      },
    }
    expect(resolveHomeChatPreview("", storage)).toBe(false)
    expect(resolveHomeChatPreview("?homeChat=1", storage)).toBe(true)
    expect(resolveHomeChatPreview("?authReason=signed-out", storage)).toBe(true)
    expect(resolveHomeChatPreview("", storage)).toBe(true)
    expect(resolveHomeChatPreview("?homeChat=0", storage)).toBe(false)
    expect(resolveHomeChatPreview("", storage)).toBe(false)
  })
  it("honors the URL when storage is unavailable without enabling other tabs", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
    }
    expect(resolveHomeChatPreview("?homeChat=1", blocked)).toBe(true)
    expect(resolveHomeChatPreview("", blocked)).toBe(false)
    expect(resolveHomeChatPreview("?homeChat=0", blocked)).toBe(false)
    expect(resolveHomeChatPreview("")).toBe(false)
  })
})
