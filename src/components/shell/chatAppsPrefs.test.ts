import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  aiAppKey,
  CHAT_APPS_PREFS_STORAGE_KEY,
  chatAppsPrefsStorageKey,
  chatAppsShowLabels,
  chatAppsTileStyle,
  hideChatApp,
  hiddenChatAppKeys,
  hydrateChatAppsPrefsForTests,
  isChatAppHidden,
  messagingAppKey,
  parseChatAppsPrefs,
  resetChatAppsPrefsForTests,
  setChatAppsPrefsAccount,
  setChatAppsShowLabels,
  setChatAppsTileStyle,
  showAllChatApps,
  showChatApp,
  toggleChatAppsLabels,
  toggleChatAppsTileStyle,
} from "./chatAppsPrefs"

describe("chatAppsPrefs", () => {
  beforeEach(() => {
    resetChatAppsPrefsForTests()
  })

  afterEach(() => {
    resetChatAppsPrefsForTests()
  })

  it("defaults to icon-only tiles, light backdrop style, and no hidden apps", () => {
    expect(chatAppsShowLabels()).toBe(false)
    expect(chatAppsTileStyle()).toBe("light")
    expect(hiddenChatAppKeys().size).toBe(0)
  })

  it("parses valid prefs and degrades gracefully on malformed input", () => {
    expect(parseChatAppsPrefs(null)).toEqual({
      showLabels: false,
      tileStyle: "light",
      hiddenApps: [],
    })
    expect(
      parseChatAppsPrefs({
        showLabels: true,
        tileStyle: "solid",
        hiddenApps: ["provider:slack", "", 42, "provider:slack", "agent:a1"],
      })
    ).toEqual({
      showLabels: true,
      tileStyle: "solid",
      hiddenApps: ["provider:slack", "agent:a1"],
    })
    expect(
      parseChatAppsPrefs({ showLabels: "yes", tileStyle: "neon" })
    ).toEqual({
      showLabels: false,
      tileStyle: "light",
      hiddenApps: [],
    })
  })

  it("persists label, style, and hidden-app changes across reloads", () => {
    toggleChatAppsLabels()
    expect(chatAppsShowLabels()).toBe(true)

    toggleChatAppsTileStyle()
    expect(chatAppsTileStyle()).toBe("solid")

    const telegramKey = messagingAppKey("telegram")
    const claudeKey = aiAppKey("ai-claude")
    hideChatApp(telegramKey)
    hideChatApp(claudeKey)
    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    // Verify localStorage payload and rehydration.
    const stored = localStorage.getItem(CHAT_APPS_PREFS_STORAGE_KEY)
    expect(stored).not.toBeNull()
    setChatAppsShowLabels(false)
    setChatAppsTileStyle("light")
    showAllChatApps()
    localStorage.setItem(CHAT_APPS_PREFS_STORAGE_KEY, stored!)
    hydrateChatAppsPrefsForTests()

    expect(chatAppsShowLabels()).toBe(true)
    expect(chatAppsTileStyle()).toBe("solid")
    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    showChatApp(telegramKey)
    expect(isChatAppHidden(telegramKey)).toBe(false)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    showAllChatApps()
    expect(hiddenChatAppKeys().size).toBe(0)
  })

  it("synchronizes cross-tab storage updates so label/style toggles do not clobber hidden apps", () => {
    setChatAppsPrefsAccount("user-tab-sync")
    const key = chatAppsPrefsStorageKey("user-tab-sync")
    const slackKey = messagingAppKey("slack")

    // Simulate another tab hiding Slack in localStorage and firing a storage event.
    localStorage.setItem(
      key,
      JSON.stringify({
        showLabels: false,
        tileStyle: "light",
        hiddenApps: [slackKey],
      })
    )
    window.dispatchEvent(new StorageEvent("storage", { key }))
    expect(isChatAppHidden(slackKey)).toBe(true)

    // Changing labels and tile style in this tab must keep Slack hidden.
    toggleChatAppsLabels()
    toggleChatAppsTileStyle()
    expect(chatAppsShowLabels()).toBe(true)
    expect(chatAppsTileStyle()).toBe("solid")
    expect(isChatAppHidden(slackKey)).toBe(true)

    const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
    expect(saved.hiddenApps).toEqual([slackKey])
    localStorage.removeItem(key)
  })

  it("scopes preferences per active account UID and reloads cleanly on account switch", () => {
    const discordKey = messagingAppKey("discord")
    const slackKey = messagingAppKey("slack")

    setChatAppsPrefsAccount("user-a")
    hideChatApp(discordKey)
    setChatAppsTileStyle("solid")
    setChatAppsShowLabels(true)
    expect(isChatAppHidden(discordKey)).toBe(true)
    expect(chatAppsTileStyle()).toBe("solid")
    expect(chatAppsShowLabels()).toBe(true)

    // Switching to account B must not inherit account A's choices.
    setChatAppsPrefsAccount("user-b")
    expect(isChatAppHidden(discordKey)).toBe(false)
    expect(chatAppsTileStyle()).toBe("light")
    expect(chatAppsShowLabels()).toBe(false)

    // Account B saves its own independent choices.
    hideChatApp(slackKey)
    expect(isChatAppHidden(slackKey)).toBe(true)

    // Switching back to account A restores A's preferences without B's hidden apps.
    setChatAppsPrefsAccount("user-a")
    expect(isChatAppHidden(discordKey)).toBe(true)
    expect(isChatAppHidden(slackKey)).toBe(false)
    expect(chatAppsTileStyle()).toBe("solid")
    expect(chatAppsShowLabels()).toBe(true)

    localStorage.removeItem(chatAppsPrefsStorageKey("user-a"))
    localStorage.removeItem(chatAppsPrefsStorageKey("user-b"))
  })
})
