import { describe, expect, it } from "vitest"
import { PassportVendorListSchema } from "@/api/passport"

describe("PassportVendorListSchema", () => {
  it("keeps Grok as an import source", () => {
    const parsed = PassportVendorListSchema.parse([
      { id: "chatgpt", label: "ChatGPT export (.zip)" },
      { id: "grok", label: "Grok export (.zip or .json)" },
    ])
    expect(parsed.map((v) => v.id)).toEqual(["chatgpt", "grok"])
  })

  // The backend deploys a new adapter before installed apps update. One id this
  // build has never heard of must not fail the whole list and empty the
  // dropdown, which is what a strict enum array did.
  it("drops vendor ids this client does not know instead of failing", () => {
    const result = PassportVendorListSchema.safeParse([
      { id: "chatgpt", label: "ChatGPT export (.zip)" },
      { id: "some_future_vendor", label: "Future (.zip)" },
      { id: "claude", label: "Claude export (.zip)" },
    ])
    expect(result.success).toBe(true)
    expect(result.data?.map((v) => v.id)).toEqual(["chatgpt", "claude"])
  })

  it("still rejects a response that is not a vendor list", () => {
    expect(PassportVendorListSchema.safeParse({ vendors: [] }).success).toBe(
      false
    )
  })
})
