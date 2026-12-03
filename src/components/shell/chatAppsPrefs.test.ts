import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  aiAppKey,
  CHAT_APPS_PREFS_STORAGE_KEY,
  chatAppsPrefsStorageKey,
  hideChatApp,
  hiddenChatAppKeys,
  hydrateChatAppsPrefsForTests,
  isChatAppHidden,
  messagingAppKey,
  parseChatAppsPrefs,
  resetChatAppsPrefsForTests,
  setChatAppsPrefsAccount,
  showAllChatApps,
  showChatApp,
} from "./chatAppsPrefs"

describe("chatAppsPrefs", () => {
  beforeEach(() => {
    resetChatAppsPrefsForTests()
  })

  afterEach(() => {
    resetChatAppsPrefsForTests()
  })

  it("defaults to no hidden apps", () => {
    expect(hiddenChatAppKeys().size).toBe(0)
  })

  it("parses valid prefs, ignores legacy showLabels and tileStyle fields, and degrades gracefully on malformed input", () => {
    expect(parseChatAppsPrefs(null)).toEqual({
      hiddenApps: [],
    })
    expect(
      parseChatAppsPrefs({
        showLabels: true,
        tileStyle: "light",
        hiddenApps: ["provider:slack", "", 42, "provider:slack", "agent:a1"],
      })
    ).toEqual({
      hiddenApps: ["provider:slack", "agent:a1"],
    })
    expect(
      parseChatAppsPrefs({ showLabels: "yes", tileStyle: "neon" })
    ).toEqual({
      hiddenApps: [],
    })
  })

  it("persists hidden-app changes across reloads", () => {
    const telegramKey = messagingAppKey("telegram")
    const claudeKey = aiAppKey("ai-claude")
    hideChatApp(telegramKey)
    hideChatApp(claudeKey)
    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    // Verify localStorage payload and rehydration.
    const stored = localStorage.getItem(CHAT_APPS_PREFS_STORAGE_KEY)
    expect(stored).not.toBeNull()
    showAllChatApps()
    localStorage.setItem(CHAT_APPS_PREFS_STORAGE_KEY, stored!)
    hydrateChatAppsPrefsForTests()

    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    showChatApp(telegramKey)
    expect(isChatAppHidden(telegramKey)).toBe(false)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    showAllChatApps()
    expect(hiddenChatAppKeys().size).toBe(0)
  })

  it("synchronizes cross-tab storage updates so local edits do not clobber hidden apps from another tab", () => {
    setChatAppsPrefsAccount("user-tab-sync")
    const key = chatAppsPrefsStorageKey("user-tab-sync")
    const slackKey = messagingAppKey("slack")
    const discordKey = messagingAppKey("discord")

    // Simulate another tab hiding Slack in localStorage and firing a storage event.
    localStorage.setItem(
      key,
      JSON.stringify({
        hiddenApps: [slackKey],
      })
    )
    window.dispatchEvent(new StorageEvent("storage", { key }))
    expect(isChatAppHidden(slackKey)).toBe(true)

    // Hiding Discord in this tab must keep Slack hidden.
    hideChatApp(discordKey)
    expect(isChatAppHidden(slackKey)).toBe(true)
    expect(isChatAppHidden(discordKey)).toBe(true)

    const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
    expect(saved.hiddenApps).toEqual([slackKey, discordKey])
    localStorage.removeItem(key)
  })

  it("scopes preferences per active account UID and reloads cleanly on account switch", () => {
    const discordKey = messagingAppKey("discord")
    const slackKey = messagingAppKey("slack")

    setChatAppsPrefsAccount("user-a")
    hideChatApp(discordKey)
    expect(isChatAppHidden(discordKey)).toBe(true)

    // Switching to account B must not inherit account A's choices.
    setChatAppsPrefsAccount("user-b")
    expect(isChatAppHidden(discordKey)).toBe(false)

    // Account B saves its own independent choices.
    hideChatApp(slackKey)
    expect(isChatAppHidden(slackKey)).toBe(true)

    // Switching back to account A restores A's preferences without B's hidden apps.
    setChatAppsPrefsAccount("user-a")
    expect(isChatAppHidden(discordKey)).toBe(true)
    expect(isChatAppHidden(slackKey)).toBe(false)

    localStorage.removeItem(chatAppsPrefsStorageKey("user-a"))
    localStorage.removeItem(chatAppsPrefsStorageKey("user-b"))
  })
})
