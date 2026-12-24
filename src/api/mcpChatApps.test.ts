import { describe, expect, it } from "vitest"
import {
  allowlistHasChatTools,
  allowlistWithChatTools,
  CHAT_TOOL_NAMES,
  type ChatAppChoice,
  picksFor,
  stillPicked,
} from "./mcpChatApps"

const tg: ChatAppChoice = {
  connection_id: "tg",
  account_binding:
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  platform: "telegram",
  platform_name: "Telegram",
  label: "@alice",
  available: true,
}
const slack: ChatAppChoice = {
  connection_id: "slack",
  account_binding:
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  platform: "slack",
  platform_name: "Slack",
  label: "Acme",
  available: true,
}
const gone: ChatAppChoice = {
  connection_id: "gone",
  platform: "telegram",
  platform_name: "Telegram",
  label: "@old",
  available: false,
  unavailable_reason: "disconnected",
}

describe("picksFor", () => {
  it("pins each ticked available app to the binding shown", () => {
    expect(picksFor([tg, slack, gone], ["tg", "gone"])).toEqual([
      {
        connection_id: "tg",
        account_binding:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    ])
  })
})

describe("stillPicked", () => {
  it("drops a pick whose app was disconnected or rebound", () => {
    const rebound = {
      connection_id: "slack",
      account_binding:
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      platform: "slack",
    }
    expect(
      stillPicked(
        [tg, slack, gone],
        [
          {
            connection_id: "tg",
            account_binding:
              "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            platform: "telegram",
          },
          rebound,
          {
            connection_id: "gone",
            account_binding:
              "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            platform: "telegram",
          },
        ]
      )
    ).toEqual(["tg"])
  })
})

describe("allowlistWithChatTools", () => {
  const chat = [...CHAT_TOOL_NAMES]
  it("adds the chat tools to a named allowlist", () => {
    const next = allowlistWithChatTools(["search_memories"], [], true)
    expect(next).toEqual(["search_memories", ...chat])
    expect(allowlistHasChatTools(next ?? [])).toBe(true)
  })
  it("lists today's catalog for an every-tool key", () => {
    expect(allowlistWithChatTools([], ["save_memory", ...chat], true)).toEqual([
      "save_memory",
      ...chat,
    ])
    // No catalog yet: nothing is changed rather than narrowing the key.
    expect(allowlistWithChatTools([], [], true)).toBeNull()
  })
  it("is a no-op when the chat tools are already listed", () => {
    expect(
      allowlistWithChatTools(["save_memory", ...chat], [], true)
    ).toBeNull()
  })
  it("removes the chat tools without ever emptying the list", () => {
    expect(allowlistWithChatTools(["save_memory", ...chat], [], false)).toEqual(
      ["save_memory"]
    )
    // Empty would mean every tool: keep the list, clear the apps instead.
    expect(allowlistWithChatTools(chat, [], false)).toBeNull()
    expect(allowlistWithChatTools([], [], false)).toBeNull()
  })
})
