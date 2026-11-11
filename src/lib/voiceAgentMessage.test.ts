import { describe, expect, it } from "vitest"

import { isVoiceAgentMessage, voiceAgentMetadata } from "./voiceAgentMessage"

describe("voiceAgentMessage", () => {
  it("reads only the exact mark the backend records", () => {
    expect(isVoiceAgentMessage({ metadata: voiceAgentMetadata() })).toBe(true)
    expect(isVoiceAgentMessage({ metadata: { voiceAgent: true } })).toBe(true)
    for (const metadata of [
      undefined,
      {},
      { voiceAgent: "true" },
      { voiceAgent: 1 },
      { conversationStart: "home" },
    ]) {
      expect(isVoiceAgentMessage({ metadata })).toBe(false)
    }
  })
})
