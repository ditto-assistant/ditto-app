import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { DITTO_CODE_SYSTEM_KIND } from "@/lib/codeThreads"
import { isDittoCodeAgent, withoutDittoCode } from "./dittoCodeFilter"

describe("Ditto Code agent identity", () => {
  it.each([
    { name: "inference:ditto-code" },
    { name: "Ordinary", metadata: { source: "ditto-code" } },
  ])("preserves an unrelated agent sharing reserved text: %j", (values) => {
    const agent = ChatAgentSchema.parse({ id: "ordinary", ...values })
    expect(withoutDittoCode([], [agent]).agents).toEqual([agent])
  })
  it("recognizes an endpoint's system marker and known agent ID", () => {
    const marked = ChatAgentSchema.parse({
      id: "marked",
      metadata: { inference: { systemKind: DITTO_CODE_SYSTEM_KIND } },
    })
    const known = ChatAgentSchema.parse({ id: "known" })
    expect(withoutDittoCode([], [marked]).agents).toEqual([])
    expect(isDittoCodeAgent(known, new Set(["known"]))).toBe(true)
  })
})
