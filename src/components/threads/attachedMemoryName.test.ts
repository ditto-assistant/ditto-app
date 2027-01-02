import { describe, expect, it } from "vitest"
import type { ComprehensivePairDetails } from "@/api/kg"
import { attachedMemoryName } from "./attachedMemoryName"

const detail = (
  over: Partial<ComprehensivePairDetails> = {}
): ComprehensivePairDetails => ({
  id: "a",
  title: "Memory Pair",
  description: "",
  timestamp: null,
  timestampFormatted: "",
  subjects: [],
  ...over,
})
const text = (content: string) => [{ type: "text", content }]

describe("attachedMemoryName", () => {
  it("prefers the title, then the memory's own text, then its description", () => {
    expect(
      attachedMemoryName(detail({ title: "Layout", input: text("Hello") }))
    ).toBe("Layout")
    expect(
      attachedMemoryName(detail({ input: text("Hello"), description: "About" }))
    ).toBe("Hello")
    expect(attachedMemoryName(detail({ description: "About" }))).toBe("About")
    expect(attachedMemoryName(detail())).toBe("")
    expect(attachedMemoryName(undefined)).toBe("")
  })

  it.each(["MEMORY", "Untitled", " memory pair "])(
    "takes %j for no title",
    (title) => {
      expect(attachedMemoryName(detail({ title, input: text("Hello") }))).toBe(
        "Hello"
      )
    }
  )

  it("never shows a connector record it can't read", () => {
    expect(
      attachedMemoryName(
        detail({
          source: "chat:telegram:group",
          input: text("[telegram conversation= provider_user_id=12345"),
        })
      )
    ).toBe("")
  })
})
