import { describe, expect, it } from "vitest"
import {
  ChatSectionListSchema,
  chatSectionsPath,
  normalizeChatSectionName,
} from "./chatSections"

describe("chat sections API helpers", () => {
  it("scopes non-main graphs with ?graph= and leaves main unscoped", () => {
    expect(chatSectionsPath("/api/v5/chat-sections")).toBe(
      "/api/v5/chat-sections"
    )
    expect(chatSectionsPath("/api/v5/chat-sections", "main")).toBe(
      "/api/v5/chat-sections"
    )
    expect(chatSectionsPath("/api/v5/chat-sections", "app_7_u1")).toBe(
      "/api/v5/chat-sections?graph=app_7_u1"
    )
  })

  it("trims names and bounds them to 60 characters, counting emoji once", () => {
    expect(normalizeChatSectionName("  Launch week  ")).toBe("Launch week")
    expect(normalizeChatSectionName("   ")).toBe("")
    expect(normalizeChatSectionName("🚀".repeat(70))).toBe("🚀".repeat(60))
  })

  it("accepts the backend list shape and defaults missing thread ids", () => {
    const parsed = ChatSectionListSchema.parse({
      sections: [{ id: "a", name: "Work", position: 0 }],
    })
    expect(parsed.sections[0]?.threadIds).toEqual([])
  })
})
