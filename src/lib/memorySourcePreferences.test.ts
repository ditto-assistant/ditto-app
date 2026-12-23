import { beforeEach, describe, expect, it } from "vitest"
import {
  CHAT_APP_RECALL_STORAGE_KEY,
  chatAppProviderIsSelected,
  pruneChatAppRecallPreference,
  readChatAppRecallPreference,
  selectedChatAppProviders,
  toggleChatAppProvider,
  writeChatAppRecallPreference,
} from "./memorySourcePreferences"

describe("chat app recall preferences", () => {
  beforeEach(() => localStorage.removeItem(CHAT_APP_RECALL_STORAGE_KEY))

  it("defaults cross-workspace chat recall to off", () => {
    const preference = readChatAppRecallPreference()
    expect(selectedChatAppProviders(preference)).toEqual([])
    expect(chatAppProviderIsSelected(preference, "telegram")).toBe(false)
  })

  it("supports all, none, and one-at-a-time choices", () => {
    const none = toggleChatAppProvider(
      { mode: "all", providers: [] },
      "telegram",
      false,
      ["telegram"]
    )
    expect(none).toEqual({ mode: "none", providers: [] })

    const telegram = toggleChatAppProvider(none, "telegram", true, [
      "telegram",
      "slack",
    ])
    expect(telegram).toEqual({ mode: "custom", providers: ["telegram"] })
    expect(selectedChatAppProviders(telegram)).toEqual(["telegram"])

    const all = toggleChatAppProvider(telegram, "slack", true, [
      "telegram",
      "slack",
    ])
    expect(all).toEqual({ mode: "all", providers: [] })
  })

  it("persists a custom choice", () => {
    writeChatAppRecallPreference({
      mode: "custom",
      providers: ["telegram"],
    })
    expect(readChatAppRecallPreference()).toEqual({
      mode: "custom",
      providers: ["telegram"],
    })
  })

  it("drops disconnected providers when the user changes a custom choice", () => {
    expect(
      toggleChatAppProvider(
        { mode: "custom", providers: ["discord", "telegram"] },
        "telegram",
        false,
        ["telegram", "slack"]
      )
    ).toEqual({ mode: "none", providers: [] })
  })

  it("prunes disconnected providers as the live connection list changes", () => {
    expect(
      pruneChatAppRecallPreference(
        { mode: "custom", providers: ["discord", "telegram"] },
        ["telegram", "slack"]
      )
    ).toEqual({ mode: "custom", providers: ["telegram"] })
    expect(
      pruneChatAppRecallPreference({ mode: "custom", providers: ["discord"] }, [
        "telegram",
      ])
    ).toEqual({ mode: "none", providers: [] })
  })
})
