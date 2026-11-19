import { describe, expect, it } from "vitest"
import { discordConversationURLs } from "./local-chat-model"

describe("Discord local conversation links", () => {
  it("opens a direct message in Discord with a web fallback", () => {
    expect(discordConversationURLs({ id: "12345678901234567", title: "DM", kind: "direct" })).toEqual({
      app: "discord://-/channels/@me/12345678901234567",
      web: "https://discord.com/channels/@me/12345678901234567",
    })
  })

  it("opens a server thread by its own channel ID", () => {
    expect(discordConversationURLs({ id: "12345678901234569", title: "Thread", kind: "thread", guildId: "12345678901234567", parentId: "12345678901234568" })?.web).toBe(
      "https://discord.com/channels/12345678901234567/12345678901234569"
    )
  })

  it("rejects untrusted channel IDs", () => {
    expect(discordConversationURLs({ id: "../evil", title: "Bad", kind: "direct" })).toBeUndefined()
    expect(discordConversationURLs({ id: "12345678901234567", title: "Thread", kind: "thread" })).toBeUndefined()
    expect(discordConversationURLs({ id: "12345678901234567", title: "Channel", kind: "channel" })).toBeUndefined()
  })
})
