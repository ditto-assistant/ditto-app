import { describe, expect, it } from "vitest"
import { resolveHomeChatPreview } from "./homeChatPreview"

describe("Home chat default entry", () => {
  it("opens Home chat by default and retains an explicit opt-out through sign-in", () => {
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
    expect(resolveHomeChatPreview("", storage)).toBe(true)
    expect(resolveHomeChatPreview("?homeChat=1", storage)).toBe(true)
    expect(resolveHomeChatPreview("?authReason=signed-out", storage)).toBe(true)
    expect(resolveHomeChatPreview("", storage)).toBe(true)
    expect(resolveHomeChatPreview("?homeChat=0", storage)).toBe(false)
    expect(resolveHomeChatPreview("", storage)).toBe(false)
  })
  it("defaults on when storage is unavailable and honors explicit URL opt-out", () => {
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
    expect(resolveHomeChatPreview("", blocked)).toBe(true)
    expect(resolveHomeChatPreview("?homeChat=0", blocked)).toBe(false)
    expect(resolveHomeChatPreview("")).toBe(true)
  })
})
