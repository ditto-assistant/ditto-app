import { describe, expect, it } from "vitest"
import type { MainSurface } from "@/hooks/useHomeScreen"
import { v2ChatNeedsBack } from "./v2ChatNeedsBack"

describe("mobile chat Back destination", () => {
  it("omits Back on fresh home and ordinary Main drafts", () => {
    expect(v2ChatNeedsBack("new-chat", undefined, "main")).toBe(false)
    expect(v2ChatNeedsBack("new-chat", "main", "main")).toBe(false)
    expect(v2ChatNeedsBack("new-chat", "main:design", "main:design")).toBe(
      false
    )
    expect(v2ChatNeedsBack("new-chat", "main", "main:design")).toBe(false)
  })

  it("preserves Back for explicit agent draft subflows", () => {
    expect(v2ChatNeedsBack("new-chat", "research-agent", "main")).toBe(true)
    expect(v2ChatNeedsBack("new-chat", "research-agent", "main:design")).toBe(
      true
    )
  })

  it("preserves Back for existing conversations including external and canonical Main chats", () => {
    expect(v2ChatNeedsBack("chat", undefined, "main")).toBe(true)
    expect(v2ChatNeedsBack("chat", undefined, "main:design")).toBe(true)
  })

  it.each<MainSurface>(["files", "settings", "ai", "connections", "friends"])(
    "does not leak a pending agent into the %s header",
    (surface) =>
      expect(v2ChatNeedsBack(surface, "research-agent", "main")).toBe(false)
  )
})
