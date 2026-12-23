import { describe, expect, it } from "vitest"
import { chatPlatformActivity } from "./chatPlatformActivity"

const base = {
  source: "discord",
  sourceContext: "discord channel 123",
  prompt: "<@bot> is the miner down?",
  response: "Checking the logs now.",
}

describe("chatPlatformActivity", () => {
  it("folds a chat_platform pair into their message and the agent's reply", () => {
    const activity = chatPlatformActivity({
      ...base,
      messageOrigin: "chat_platform",
    })
    expect(activity).toEqual({
      platform: "discord",
      direct: false,
      messages: [
        { speaker: "", text: base.prompt, continuation: false },
        { speaker: "Ditto", text: base.response, continuation: false },
      ],
    })
  })

  it("marks a direct message", () => {
    expect(
      chatPlatformActivity({
        ...base,
        messageOrigin: "chat_platform",
        sourceContext: "discord direct message",
      })?.direct
    ).toBe(true)
  })

  it("never selects a pair by its text or source alone", () => {
    expect(chatPlatformActivity(base)).toBeNull()
    expect(chatPlatformActivity({ ...base, messageOrigin: "mcp" })).toBeNull()
  })

  it("keeps an unknown platform readable", () => {
    expect(
      chatPlatformActivity({
        ...base,
        messageOrigin: "chat_platform",
        source: "matrix",
      })?.platform
    ).toBe("unknown")
  })
})
