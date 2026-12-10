import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  aiAppKey,
  applyRemoteChatAppsPrefs,
  CHAT_APPS_PREFS_STORAGE_KEY,
  chatAppOrder,
  chatAppsPrefsStorageKey,
  hideChatApp,
  hiddenChatAppKeys,
  hydrateChatAppsPrefsForTests,
  isChatAppHidden,
  mergeVisibleChatAppOrder,
  messagingAppKey,
  moveChatAppKeyInList,
  moveChatAppToIndex,
  parseChatAppsPrefs,
  reorderChatAppKeys,
  reorderChatApps,
  resetChatAppsPrefsForTests,
  setChatAppOrder,
  setChatAppsPrefsAccount,
  showAllChatApps,
  showChatApp,
  sortChatApps,
  subscribeChatAppsPrefsChanges,
} from "./chatAppsPrefs"

describe("chatAppsPrefs", () => {
  beforeEach(() => {
    resetChatAppsPrefsForTests()
  })

  afterEach(() => {
    resetChatAppsPrefsForTests()
  })

  it("defaults to no hidden apps and empty custom order", () => {
    expect(hiddenChatAppKeys().size).toBe(0)
    expect(chatAppOrder()).toEqual([])
  })

  it("parses valid prefs, ignores legacy showLabels and tileStyle fields, and degrades gracefully on malformed input", () => {
    expect(parseChatAppsPrefs(null)).toEqual({
      hiddenApps: [],
      order: [],
    })
    expect(
      parseChatAppsPrefs({
        showLabels: true,
        tileStyle: "light",
        hiddenApps: ["provider:slack", "", 42, "provider:slack", "agent:a1"],
        order: [
          " agent:a1 ",
          "",
          99,
          "provider:telegram",
          "agent:a1",
          "provider:slack",
        ],
      })
    ).toEqual({
      hiddenApps: ["provider:slack", "agent:a1"],
      order: ["agent:a1", "provider:telegram", "provider:slack"],
    })
    expect(
      parseChatAppsPrefs({ showLabels: "yes", tileStyle: "neon" })
    ).toEqual({
      hiddenApps: [],
      order: [],
    })
  })

  it("sorts entries according to saved order and appends unseen entries stably", () => {
    const entries = [
      { key: "provider:telegram", name: "Telegram" },
      { key: "provider:discord", name: "Discord" },
      { key: "provider:slack", name: "Slack" },
      { key: "agent:ai-claude", name: "Claude" },
      { key: "agent:ai-codex", name: "Codex" },
    ]

    expect(sortChatApps(entries, []).map((e) => e.key)).toEqual([
      "provider:telegram",
      "provider:discord",
      "provider:slack",
      "agent:ai-claude",
      "agent:ai-codex",
    ])

    expect(
      sortChatApps(entries, ["agent:ai-claude", "provider:slack"]).map(
        (e) => e.key
      )
    ).toEqual([
      "agent:ai-claude",
      "provider:slack",
      "provider:telegram",
      "provider:discord",
      "agent:ai-codex",
    ])
  })

  it("moves keys within lists, clamps bounds, and preserves hidden app slots during merge", () => {
    const keys = ["a", "b", "c", "d"]
    expect(moveChatAppKeyInList(keys, "d", 0)).toEqual(["d", "a", "b", "c"])
    expect(moveChatAppKeyInList(keys, "a", 99)).toEqual(["b", "c", "d", "a"])
    expect(moveChatAppKeyInList(keys, "b", -5)).toEqual(["b", "a", "c", "d"])
    expect(moveChatAppKeyInList(keys, "missing", 1)).toEqual(keys)

    // Hidden key "h" stays in slot 1 when visible keys [a, b, c] reorder to [c, a, b].
    expect(
      mergeVisibleChatAppOrder(["a", "h", "b", "c"], ["c", "a", "b"])
    ).toEqual(["c", "h", "a", "b"])

    expect(
      reorderChatAppKeys(["a", "b", "c"], "c", "a", ["a", "h", "b", "c"])
    ).toEqual(["c", "h", "a", "b"])
  })

  it("persists hidden-app and order changes across reloads", () => {
    const telegramKey = messagingAppKey("telegram")
    const discordKey = messagingAppKey("discord")
    const claudeKey = aiAppKey("ai-claude")

    expect(
      reorderChatApps(
        [telegramKey, discordKey, claudeKey],
        claudeKey,
        telegramKey
      )
    ).toBe(true)
    expect(chatAppOrder()).toEqual([claudeKey, telegramKey, discordKey])

    hideChatApp(telegramKey)
    hideChatApp(claudeKey)
    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)
    // Hiding keeps saved order intact.
    expect(chatAppOrder()).toEqual([claudeKey, telegramKey, discordKey])

    // Verify localStorage payload and rehydration.
    const stored = localStorage.getItem(CHAT_APPS_PREFS_STORAGE_KEY)
    expect(stored).not.toBeNull()
    showAllChatApps()
    setChatAppOrder([])
    localStorage.setItem(CHAT_APPS_PREFS_STORAGE_KEY, stored!)
    hydrateChatAppsPrefsForTests()

    expect(isChatAppHidden(telegramKey)).toBe(true)
    expect(isChatAppHidden(claudeKey)).toBe(true)
    expect(chatAppOrder()).toEqual([claudeKey, telegramKey, discordKey])

    showChatApp(telegramKey)
    expect(isChatAppHidden(telegramKey)).toBe(false)
    expect(isChatAppHidden(claudeKey)).toBe(true)

    showAllChatApps()
    expect(hiddenChatAppKeys().size).toBe(0)
    expect(chatAppOrder()).toEqual([claudeKey, telegramKey, discordKey])
  })

  it("returns false for no-op reorder calls without emitting change notifications", () => {
    const listener = vi.fn()
    const unsubscribe = subscribeChatAppsPrefsChanges(listener)
    try {
      expect(moveChatAppToIndex(["a", "b"], "a", 0)).toBe(false)
      expect(moveChatAppToIndex(["a", "b"], "missing", 1)).toBe(false)
      expect(reorderChatApps(["a", "b"], "a", "a")).toBe(false)
      expect(listener).not.toHaveBeenCalled()

      expect(reorderChatApps(["a", "b"], "b", "a")).toBe(true)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(
        { hiddenApps: [], order: ["b", "a"] },
        null
      )
    } finally {
      unsubscribe()
    }
  })

  it("synchronizes cross-tab storage updates for both hidden apps and order", () => {
    setChatAppsPrefsAccount("user-tab-sync")
    const key = chatAppsPrefsStorageKey("user-tab-sync")
    const slackKey = messagingAppKey("slack")
    const discordKey = messagingAppKey("discord")
    const telegramKey = messagingAppKey("telegram")

    // Simulate another tab hiding Slack and saving a custom order in localStorage.
    localStorage.setItem(
      key,
      JSON.stringify({
        hiddenApps: [slackKey],
        order: [discordKey, telegramKey, slackKey],
      })
    )
    window.dispatchEvent(new StorageEvent("storage", { key }))
    expect(isChatAppHidden(slackKey)).toBe(true)
    expect(chatAppOrder()).toEqual([discordKey, telegramKey, slackKey])

    // Hiding Discord in this tab must keep both Slack hidden and the synced order.
    hideChatApp(discordKey)
    expect(isChatAppHidden(slackKey)).toBe(true)
    expect(isChatAppHidden(discordKey)).toBe(true)

    const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
    expect(saved.hiddenApps).toEqual([slackKey, discordKey])
    expect(saved.order).toEqual([discordKey, telegramKey, slackKey])
    localStorage.removeItem(key)
  })

  it("scopes both hidden apps and order per active account UID", () => {
    const discordKey = messagingAppKey("discord")
    const slackKey = messagingAppKey("slack")
    const telegramKey = messagingAppKey("telegram")

    setChatAppsPrefsAccount("user-a")
    hideChatApp(discordKey)
    setChatAppOrder([slackKey, telegramKey, discordKey])
    expect(isChatAppHidden(discordKey)).toBe(true)
    expect(chatAppOrder()).toEqual([slackKey, telegramKey, discordKey])

    // Switching to account B must not inherit account A's choices.
    setChatAppsPrefsAccount("user-b")
    expect(isChatAppHidden(discordKey)).toBe(false)
    expect(chatAppOrder()).toEqual([])

    // Account B saves its own independent choices.
    hideChatApp(slackKey)
    setChatAppOrder([telegramKey, discordKey])
    expect(isChatAppHidden(slackKey)).toBe(true)
    expect(chatAppOrder()).toEqual([telegramKey, discordKey])

    // Switching back to account A restores A's preferences without B's state.
    setChatAppsPrefsAccount("user-a")
    expect(isChatAppHidden(discordKey)).toBe(true)
    expect(isChatAppHidden(slackKey)).toBe(false)
    expect(chatAppOrder()).toEqual([slackKey, telegramKey, discordKey])

    localStorage.removeItem(chatAppsPrefsStorageKey("user-a"))
    localStorage.removeItem(chatAppsPrefsStorageKey("user-b"))
  })

  it("applies remote synced preferences for the active account without re-emitting local writes", () => {
    const listener = vi.fn()
    const unsubscribe = subscribeChatAppsPrefsChanges(listener)
    try {
      setChatAppsPrefsAccount("user-sync")
      applyRemoteChatAppsPrefs("user-other", {
        order: ["provider:slack"],
        hiddenApps: ["provider:discord"],
      })
      expect(chatAppOrder()).toEqual([])

      applyRemoteChatAppsPrefs("user-sync", {
        order: ["agent:ai-claude", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
      expect(chatAppOrder()).toEqual(["agent:ai-claude", "provider:telegram"])
      expect(isChatAppHidden("provider:discord")).toBe(true)
      expect(listener).not.toHaveBeenCalled()

      const saved = JSON.parse(
        localStorage.getItem(chatAppsPrefsStorageKey("user-sync")) ?? "{}"
      )
      expect(saved).toEqual({
        order: ["agent:ai-claude", "provider:telegram"],
        hiddenApps: ["provider:discord"],
      })
    } finally {
      unsubscribe()
      localStorage.removeItem(chatAppsPrefsStorageKey("user-sync"))
    }
  })
})
