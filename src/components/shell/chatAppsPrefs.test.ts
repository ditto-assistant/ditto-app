import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  aiAppKey,
  CHAT_APPS_PREFS_STORAGE_KEY,
  chatAppsShowLabels,
  chatAppsTileStyle,
  hideChatApp,
  hiddenChatAppKeys,
  hydrateChatAppsPrefsForTests,
  isChatAppHidden,
  messagingAppKey,
  parseChatAppsPrefs,
  resetChatAppsPrefsForTests,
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
})
