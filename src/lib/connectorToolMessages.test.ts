import { describe, expect, it } from "vitest"
import { parseConnectorToolMessages } from "./connectorToolMessages"

describe("parseConnectorToolMessages", () => {
  it("reads Discord and Telegram snake_case pages oldest first", () => {
    expect(
      parseConnectorToolMessages("discord_read_messages", {
        messages: [
          { text: "two", sender_name: "Sam" },
          { text: "one", sender_name: "Sam" },
          { text: "zero", sender_name: "Priya" },
        ],
      })
    ).toEqual({
      platform: "discord",
      messages: [
        { speaker: "Priya", text: "zero", continuation: false },
        { speaker: "Sam", text: "one", continuation: false },
        { speaker: "Sam", text: "two", continuation: true },
      ],
    })
    expect(
      parseConnectorToolMessages("telegram_search_messages", {
        messages: [{ text: "hi", sender_name: "Ana" }],
      })?.platform
    ).toBe("telegram")
  })

  it("reads Slack and WhatsApp camelCase connector messages", () => {
    expect(
      parseConnectorToolMessages("slack_personal_read_messages", {
        messages: [{ text: "ship it", senderName: "Lee", sentAt: "x" }],
      })
    ).toEqual({
      platform: "slack",
      messages: [{ speaker: "Lee", text: "ship it", continuation: false }],
    })
    expect(
      parseConnectorToolMessages("whatsapp_read_messages", {
        messages: [{ text: "ok" }],
      })?.messages
    ).toEqual([{ speaker: "", text: "ok", continuation: false }])
    expect(
      parseConnectorToolMessages("google_messages_read_messages", {
        messages: [{ text: "on my way", sender_name: "Mom" }],
      })
    ).toEqual({
      platform: "googlemessages",
      messages: [{ speaker: "Mom", text: "on my way", continuation: false }],
    })
    expect(
      parseConnectorToolMessages("google_messages_search_chats", {
        matches: [{ text: "dinner at 7", sender_name: "Mom" }],
      })
    ).toEqual({
      platform: "googlemessages",
      messages: [{ speaker: "Mom", text: "dinner at 7", continuation: false }],
    })
  })

  it("trims sender names so padded duplicates still group", () => {
    expect(
      parseConnectorToolMessages("discord_read_messages", {
        messages: [
          { text: "two", sender_name: "Sam " },
          { text: "one", sender_name: " Sam" },
        ],
      })?.messages
    ).toEqual([
      { speaker: "Sam", text: "one", continuation: false },
      { speaker: "Sam", text: "two", continuation: true },
    ])
  })

  it("recognizes every Slack read tool, not only the personal ones", () => {
    expect(
      parseConnectorToolMessages("slack_search_messages", {
        messages: [{ text: "found it", senderName: "Lee" }],
      })?.platform
    ).toBe("slack")
  })

  it("returns null for anything that is not a connector message page", () => {
    for (const [name, output] of [
      ["discord_list_channels", { channels: [{ title: "#a" }] }],
      ["discord_read_messages", { messages: [] }],
      ["discord_read_messages", { messages: [{ text: "  " }] }],
      ["discord_read_messages", { messages: [{ body: "no text field" }] }],
      ["discord_read_messages", { messages: ["plain string"] }],
      ["discord_read_messages", "plain text"],
      ["discord_read_messages", null],
      ["search_web", { messages: [{ text: "not a connector" }] }],
      ["github__list_issues", { messages: [{ text: "x" }] }],
    ] as const) {
      expect(parseConnectorToolMessages(name, output)).toBeNull()
    }
  })
})
