import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import { GenUICardSchema } from "@/components/chat-message/genUIProtocol"
import {
  capabilityCard,
  matchTopic,
  tabForCapabilityLink,
} from "./capabilities"

describe("capability matching", () => {
  it("finds the thing the user named, even when it is not a setting", () => {
    // The message that produced nothing: GitHub is an integration, not a
    // one-of-N preference, so the settings registry had no entry for it.
    expect(matchTopic("show me github settings")?.title).toBe("GitHub")
    expect(matchTopic("connect my github")?.title).toBe("GitHub")
  })

  it("covers Settings tabs the enumerable registry never reached", () => {
    for (const [prompt, expected] of [
      ["show me model settings", "Models"],
      // The Memory settings tab is gone (#2573); memory questions now land
      // on the elastic short-term memory explainer.
      ["open memory settings", "How Ditto processes memory in the background"],
      ["where is my usage", "Plans & usage"],
      ["show me workflows", "Workflows"],
    ] as const) {
      expect(matchTopic(prompt)?.title, prompt).toBe(expected)
    }
  })

  it("refuses to guess from a word that identifies nothing", () => {
    // Every topic would tie on a bare "settings", so the answer would be
    // arbitrary — better to say nothing and let the model answer.
    expect(matchTopic("settings")).toBeNull()
    expect(matchTopic("show me the settings")).toBeNull()
    expect(matchTopic("hello")).toBeNull()
  })

  it("DOES the thing rather than explaining where to do it", () => {
    // A card that lists steps and then sends you to Settings has written
    // instructions. GitHub connects from the card itself.
    const card = capabilityCard(matchTopic("show me github settings")!)
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
    expect(card.title).toBe("GitHub")
    expect(card.actions[0]).toMatchObject({
      action: "connectGitHub",
      label: "Connect GitHub",
    })
    expect(card.actions[0]).not.toMatchObject({ action: "openSettingsTab" })
  })

  it("falls back to opening the tab where no in-card action exists yet", () => {
    const card = capabilityCard(matchTopic("show me model settings")!)
    expect(card.actions[0]).toMatchObject({
      action: "openSettingsTab",
      args: { tab: "models" },
    })
  })

  it("offers no button when there is nowhere to land", async () => {
    const { curatedCapabilities } = await import("@/capabilities/prose")
    const noLink = curatedCapabilities.find((c) => !c.deepLink)
    if (!noLink) return
    const topic = matchTopic(noLink.title)
    if (!topic || topic.tab) return
    // A button that navigates nowhere is worse than no button.
    expect(capabilityCard(topic).actions).toEqual([])
  })

  it("every card it can build is valid and uses a registered action", async () => {
    const { ACTION_KEYS } = await import("../actions/registry")
    const { settingsTabProse } = await import("@/capabilities/prose")
    for (const entry of settingsTabProse) {
      const topic = matchTopic(entry.exampleQueries[0] ?? entry.tab)
      if (!topic) continue
      const card = capabilityCard(topic)
      expect(GenUICardSchema.safeParse(card).success, entry.tab).toBe(true)
      for (const action of card.actions) {
        if (action.kind === "invoke") {
          expect(ACTION_KEYS, entry.tab).toContain(action.action)
        }
      }
    }
  })
})

describe("an enumerable setting still wins", () => {
  it("hands over the control rather than a link to the tab", async () => {
    const { provideCard, clearCardProviders } = await import("./live")
    // "set it to light mode" must produce the Theme control, not the
    // Interface tab — the card that can DO the thing wins.
    const result = await provideCard("can you set it to light mode")
    expect(result?.card.settingControl?.key).toBe("theme")
    clearCardProviders()
  })
})

describe("it must not swallow ordinary messages", () => {
  it("leaves prompts that merely brush a keyword to the model", () => {
    // "What is this?" once scored a 1 on a substring and short-circuited the
    // prompt entirely — 70 LLM tests failed because fetch was never called.
    for (const prompt of [
      "What is this?",
      "what do you think",
      "summarise this document",
      "write me a poem",
      "hello there",
      "can you help",
      "tell me about that",
    ]) {
      expect(matchTopic(prompt), prompt).toBeNull()
    }
  })
})

describe("capability destination mapping", () => {
  // Every page is a Settings tab (DITTO-2472); links written with a retired
  // Customize prefix (an older manifest, the backend's copy) still land.
  it.each([
    ["/settings/preferences", "preferences"],
    ["/settings/models", "models"],
    ["/ai/models", "models"],
    ["/ai/agents", "agents"],
    ["/customize/models", "models"],
    ["/customize/workflows", "workflows"],
    ["/settings/consoles", "consoles"],
    ["/connections/apps", "apps"],
    ["/settings/apps", "apps"],
    ["/connections/mcp", "mcp"],
    // Moved to Settings > Data & Privacy (DITTO-2126); old links still land.
    ["/connections/storage", "storage"],
    ["/settings/storage", "storage"],
    ["/connections/secrets", "secrets"],
    ["/connections/models", "models"],
    // Ditto Code lives under Models; Teleport has its own tab under Data controls.
    ["/connections/ditto-code", "ditto-code"],
    ["/connections/teleport", "teleport"],
    ["/customize/teleport", "teleport"],
    ["/settings/teleport", "teleport"],
    ["/settings/local-computer", "local-computer"],
  ])("resolves %s to Settings → %s", async (path, tab) => {
    const { mainSurface, requestSettings, settingsSurfaceTab } =
      await import("@/hooks/useHomeScreen")
    const target = tabForCapabilityLink(path)
    expect(target).toBe(tab)
    requestSettings(target!)
    flush()
    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe(tab)
  })

  it.each([
    undefined,
    "/ai/unknown",
    "/connections/unknown",
    "/customize/unknown",
    "/settings/unknown",
    "https://example.com/ai/models",
    "/files",
  ])("does not invent a settings action for %s", (path) => {
    expect(tabForCapabilityLink(path)).toBeUndefined()
  })
})
