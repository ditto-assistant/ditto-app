import { describe, expect, it } from "vitest"
import {
  allCapabilities,
  capabilitiesByCategory,
  getCapability,
  parseCapabilityDeepLink,
  searchCapabilities,
} from "./index"
import { CapabilityManifestSchema } from "./schema"

describe("capability manifest", () => {
  it("the generated manifest is schema-valid", () => {
    const result = CapabilityManifestSchema.safeParse({
      version: "1",
      generatedFrom: ["settingsNav.tsx", "prose.ts"],
      capabilities: allCapabilities(),
    })
    expect(result.success).toBe(true)
  })

  it("preserves qualification availability and real Settings gates", () => {
    expect(getCapability("settings.dev")?.availability).toBe("internal")
    expect(getCapability("integration.calendar")?.availability).toBe(
      "conditional"
    )
    expect(getCapability("integration.calendar")?.requires).toContain(
      "calendar-connected"
    )
    // apps / chat_connectors are retired (always on): Apps is ungated.
    expect(getCapability("settings.apps")?.requiresAny).toEqual([])
    expect(getCapability("settings.referrals")?.requiresAny).toEqual([
      "feature:referrals",
    ])
    expect(getCapability("settings.referrals")?.availability).toBe(
      "conditional"
    )
    expect(getCapability("settings.developer")).toBeUndefined()
    expect(getCapability("settings.consoles")?.summary).toContain(
      "admin.heyditto.ai"
    )
    expect(getCapability("action.workflow-from-chat")?.requires).toContain(
      "feature:workflow_from_chat"
    )
  })

  it("has unique ids", () => {
    const ids = allCapabilities().map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("every configuration capability has a navigable canonical deep link", () => {
    for (const cap of allCapabilities()) {
      if (cap.kind === "settings-tab") {
        expect(parseCapabilityDeepLink(cap.deepLink)?.type).toBe("settings-tab")
      }
    }
  })

  it("preserves source-language titles from localized Settings labels", () => {
    expect(getCapability("settings.general")?.title).toBe("Profile")
    expect(getCapability("settings.storage")?.title).toBe("Private storage")
    expect(getCapability("settings.about")?.title).toBe("About Ditto")
  })
})

describe("searchCapabilities", () => {
  it("returns nothing for an empty term", () => {
    expect(searchCapabilities("")).toEqual([])
    expect(searchCapabilities("   ")).toEqual([])
  })

  // DITTO-4471: the page people see as Library was only listed as "Files".
  it("finds the Library page first by its name", () => {
    const [first] = searchCapabilities("library")
    expect(first?.title).toBe("Library")
    expect(first?.deepLink).toBe("/files")
  })

  it("finds export via the Passport keyword", () => {
    const ids = searchCapabilities("export").map((c) => c.id)
    expect(ids).toContain("settings.passport")
  })

  it("finds image generation from a natural phrasing", () => {
    const ids = searchCapabilities("draw a picture").map((c) => c.id)
    expect(ids).toContain("agent.image-generation")
  })

  it("handles filler-heavy natural language (stopwords stripped, OR match)", () => {
    // The exact query that previously returned nothing (every token had to
    // match): "walk/me/through" are stopwords, "connection" matches nothing,
    // but "mcp" should still surface the MCP feature.
    const ids = searchCapabilities("walk me through MCP connection").map(
      (c) => c.id
    )
    expect(ids).toContain("settings.mcp")
  })

  // DITTO-2651/2652: asking how to use Ditto from ChatGPT must lead to the
  // page that sets it up, not to importing ChatGPT history.
  it("sends ChatGPT setup questions to Use Ditto in other apps", () => {
    for (const query of [
      "use Ditto in ChatGPT",
      "connect ChatGPT to Ditto",
      "how do I connect ChatGPT",
    ]) {
      const ids = searchCapabilities(query).map((c) => c.id)
      expect(ids[0], query).toBe("settings.ditto-mcp")
    }
  })

  // DITTO-2651: both MCP pages are about servers. Ditto's own server is set up
  // on Use Ditto in other apps; third-party servers are added on Custom tools.
  it("tells Ditto's own MCP server apart from third-party servers", () => {
    for (const query of [
      "where is Ditto's MCP server",
      "where is Ditto's MCP server URL",
    ]) {
      const ids = searchCapabilities(query).map((c) => c.id)
      expect(ids[0], query).toBe("settings.ditto-mcp")
    }
    for (const query of [
      "add an MCP server",
      "connect a custom MCP server",
      "reconnect an MCP server",
    ]) {
      const ids = searchCapabilities(query).map((c) => c.id)
      expect(ids[0], query).toBe("settings.mcp")
    }
  })

  // DITTO-2191: asking where connected chats are must not lead to the
  // Connectors page, which only connects apps.
  it("finds connected chat apps' chats, not the page that connects them", () => {
    for (const query of [
      "where are my Telegram chats",
      "open my WhatsApp chats",
      "find my Slack chats",
    ]) {
      const ids = searchCapabilities(query).map((c) => c.id)
      expect(ids[0], query).toBe("screen.chat-app-chats")
    }
    expect(getCapability("screen.chat-app-chats")?.howTo?.[0]).toContain(
      "Chat apps"
    )
  })

  // DITTO-5227: "line" listed pipelines and "art" listed "Start from a
  // ready-made workflow". Keep in step with TestSearchMatchesWordStarts in
  // the backend's pkg/capabilities.
  it("matches words and their beginnings, not letters inside words", () => {
    const ids = (query: string) => searchCapabilities(query).map((c) => c.id)
    expect(ids("quoted line")).not.toContain("agent.recipes")
    expect(ids("line")).not.toContain("about.workflows")
    expect(ids("my art car")).not.toContain("action.workflow-templates")
    expect(ids("art")[0]).toBe("agent.image-generation")
    expect(ids("workfl")).toContain("about.workflows")
  })

  it("finds the parts of names written as one word", () => {
    expect(searchCapabilities("hub")[0]?.title).toBe("GitHub")
    expect(searchCapabilities("gpt").map((c) => c.id)).toContain(
      "settings.ditto-mcp"
    )
    expect(searchCapabilities("mail")[0]?.title).toBe("Gmail")
  })

  it("returns nothing for an all-stopword query", () => {
    expect(searchCapabilities("what can you do")).toEqual([])
  })

  it("ranks a strong title/keyword hit above a weak summary hit", () => {
    const results = searchCapabilities("voice")
    expect(results.length).toBeGreaterThan(0)
    // The Voice settings tab (title + keyword "voice") should lead.
    expect(results[0].category === "voice").toBe(true)
  })

  it("respects the limit", () => {
    // "memory" matches several capabilities; cap to 3.
    expect(searchCapabilities("memory", 3).length).toBeLessThanOrEqual(3)
  })

  it("surfaces BYOK routing and billing explanations", () => {
    const markupResults = searchCapabilities("is there a BYOK markup").map(
      (capability) => capability.id
    )
    expect(markupResults).toContain("code.byok")
    expect(markupResults).toContain("about.pricing")

    const chargedResults = searchCapabilities(
      "why did Ditto charge credits with my provider key enabled"
    )
    expect(chargedResults.map((capability) => capability.id)).toContain(
      "settings.usage"
    )

    const visibleFeatureResults = chargedResults.filter(
      (capability) => capability.kind !== "settings-tab"
    )
    expect(visibleFeatureResults.map((capability) => capability.id)).toEqual(
      expect.arrayContaining(["about.pricing", "code.byok"])
    )
    // Pricing stays on Plans & usage; keys live on Models (DITTO-2127).
    const deepLinks = Object.fromEntries(
      visibleFeatureResults.map((result) => [result.id, result.deepLink])
    )
    expect(deepLinks["about.pricing"]).toBe("/settings/usage")
    // Every page is a Settings tab (DITTO-2472).
    expect(deepLinks["code.byok"]).toBe("/settings/models")
  })
})

describe("getCapability / grouping", () => {
  it("looks up by id", () => {
    expect(getCapability("settings.passport")?.title).toBeTruthy()
    expect(getCapability("nope.not.real")).toBeUndefined()
  })

  it("groups into non-empty categories in order", () => {
    const groups = capabilitiesByCategory()
    expect(groups.length).toBeGreaterThan(0)
    for (const g of groups) expect(g.capabilities.length).toBeGreaterThan(0)
  })
})

describe("parseCapabilityDeepLink", () => {
  it("parses a settings deep link", () => {
    expect(parseCapabilityDeepLink("/settings/passport")).toEqual({
      type: "settings-tab",
      tab: "passport",
    })
  })

  it.each([
    ["/settings/models", "models"],
    ["/ai/models", "models"],
    ["/ai/router", "router"],
    ["/connections/apps", "apps"],
    ["/connections/mcp", "mcp"],
    ["/friends", "friends"],
    ["/chat/archive", "archived"],
  ])("preserves navigation intent for %s", (path, tab) => {
    expect(parseCapabilityDeepLink(path)).toEqual({ type: "settings-tab", tab })
  })

  it("maps Library and memory pages to a view", () => {
    for (const path of ["/files", "/files/tasks", "/memories/map"]) {
      expect(parseCapabilityDeepLink(path)).toEqual({ type: "view", path })
    }
    expect(parseCapabilityDeepLink("/filesystem")?.type).toBe("unknown")
  })

  it("returns unknown for other paths", () => {
    expect(parseCapabilityDeepLink("/somewhere/else")).toEqual({
      type: "unknown",
      path: "/somewhere/else",
    })
  })

  it("returns null for no link", () => {
    expect(parseCapabilityDeepLink(undefined)).toBeNull()
  })
  // Workflows: questions about the feature itself find the explainer, and a
  // plural ("workflows") matches as well as the singular.
  it("answers what workflows are and how to try one", () => {
    expect(
      searchCapabilities("what can workflows do")
        .slice(0, 3)
        .map((c) => c.id)
    ).toContain("about.workflows")
    expect(
      searchCapabilities("try a workflow without sending").map((c) => c.id)
    ).toContain("action.workflow-try")
    expect(
      searchCapabilities("why is my workflow waiting").map((c) => c.id)
    ).toContain("about.workflow-approvals")
  })

  it("answers questions, running from a chat, guides and skill import", () => {
    const ids = (query: string) => searchCapabilities(query).map((c) => c.id)
    expect(ids("can a workflow ask me a question")).toContain(
      "action.workflow-questions"
    )
    expect(ids("how do I run a workflow from a chat")).toContain(
      "action.workflow-run-in-chat"
    )
    expect(ids("what is a guide")).toContain("about.workflow-guides")
    expect(ids("can I import a Claude skill")).toContain(
      "action.workflow-import-skill"
    )
  })
})
