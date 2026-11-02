import { describe, expect, it } from "vitest"
import {
  buildViewPath,
  isDefaultChatLaunch,
  isKnownViewPath,
  parsePathToView,
} from "./viewRoutes"

describe("ordinary chat launch", () => {
  it.each(["/", "/?shell=v2", "/?snapshotTheme=light"])(
    "accepts %s",
    (path) => {
      expect(isDefaultChatLaunch(new URL(path, "https://app.test"))).toBe(true)
    }
  )
  it.each([
    // /chat is the Main chat's own path (DITTO-1771), not a fresh draft.
    "/chat",
    "/chat/",
    "/chat?snapshotTheme=light",
    "/?graph=space",
    "/chat?graph=main",
    "/?graph=",
    "/chat/main",
    "/chat/existing",
    "/settings/models",
    "/files",
    "/friends",
    "/login",
    "/signup",
    "/mcp",
    "/connect/claude",
    "/?openModal=settings&openTab=storage",
    "/?openTab=general",
    "/chat?onboarding=preview",
    "/?snapshot=chat",
    "/?notificationId=42",
    "/?sessionId=42",
    "/?futureDestination=42",
    "/#notification",
    "/?tokenSuccess=true",
  ])("preserves intentional destination %s", (path) => {
    expect(isDefaultChatLaunch(new URL(path, "https://app.test"))).toBe(false)
  })
})

describe("known view paths", () => {
  it.each([
    "/",
    "/chat",
    "/chat/abc",
    "/chat/archive",
    "/chats",
    "/files/graph",
    "/friends",
    "/studio",
    "/browser",
    "/search",
    "/temporary",
    "/ai/models",
    "/connections/apps",
    "/settings/not-a-tab",
    "/memories",
    "/code",
    "/tasks",
    "/agents",
    "/automations/code-mode",
  ])("owns %s", (path) => {
    expect(isKnownViewPath(path)).toBe(true)
  })

  it.each(["/nope", "/nonexistent-xyz", "/home", "/connect"])(
    "does not own %s (DITTO-1771)",
    (path) => {
      expect(isKnownViewPath(path)).toBe(false)
    }
  )

  it("canonical surface paths round-trip as known", () => {
    for (const path of [
      buildViewPath({
        surface: "chat",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      }),
      buildViewPath({
        surface: "agent-tasks",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
        agentTasksView: "code",
      }),
    ]) {
      expect(isKnownViewPath(path)).toBe(true)
    }
  })
})

describe("settings view routes", () => {
  it("builds the AI memory settings path for legacy Settings callers", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "groups",
        memoriesTab: "map",
      })
    ).toBe("/ai/groups")
  })

  it.each(["dittos", "groups", "graphs"])(
    "opens the Dittos tab through %s",
    (path) => {
      expect(parsePathToView(`/settings/${path}`)).toMatchObject({
        surface: "ai",
        settingsTab: "groups",
      })
    }
  )

  it("maps the legacy Graphs path to the Groups tab", () => {
    expect(parsePathToView("/settings/graphs")).toMatchObject({
      surface: "ai",
      settingsTab: "groups",
    })
  })

  it("builds the consoles path", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "consoles",
        memoriesTab: "map",
      })
    ).toBe("/settings/consoles")
  })

  // Companies, App development and Model routing moved to the consoles; their
  // old paths land on the page that links there.
  it.each([
    "/settings/router",
    "/settings/endpoints",
    "/settings/companies",
    "/settings/developer",
  ])("sends the retired %s path to the consoles page", (path) => {
    expect(parsePathToView(path)).toMatchObject({
      surface: "settings",
      settingsTab: "consoles",
    })
  })
})

describe("configuration navigation spaces", () => {
  it.each([
    // Customize opens on the first tab of its Ditto group (DITTO-2122).
    ["/ai", "ai", "instructions"],
    ["/ai/", "ai", "instructions"],
    ["/ai/agents", "ai", "agents"],
    ["/ai/models", "ai", "models"],
    ["/ai/router", "settings", "consoles"],
    ["/ai/endpoints", "settings", "consoles"],
    ["/ai/unknown", "ai", "instructions"],
    // A tab named under the wrong half of Customize opens where it lives.
    ["/ai/apps", "connections", "apps"],
    ["/connections", "connections", "apps"],
    ["/connections/mcp", "connections", "mcp"],
    // Secrets and Private storage moved to Settings (DITTO-2126).
    ["/connections/storage", "settings", "storage"],
    ["/connections/secrets", "settings", "secrets"],
    ["/settings/private-storage", "settings", "storage"],
    // Provider keys moved from Plans & usage to Models (DITTO-2127).
    ["/settings/api-keys", "ai", "models"],
    ["/settings/billing", "settings", "usage"],
    // Ditto Code joined the Ditto group, Teleport inside it (DITTO-2124).
    ["/connections/ditto-code", "ai", "ditto-code"],
    ["/connections/teleport", "ai", "ditto-code"],
    ["/connections/unknown", "connections", "apps"],
    ["/connections/models", "ai", "models"],
    ["/settings/models", "ai", "models"],
    ["/settings/apps", "connections", "apps"],
    ["/settings/preferences", "settings", "preferences"],
  ] as const)(
    "opens %s in its owning destination",
    (path, surface, settingsTab) => {
      expect(parsePathToView(path)).toEqual({
        surface,
        settingsTab,
        threadId: null,
        memoriesTab: null,
      })
    }
  )

  it.each([
    ["ai", "agents", "/ai/agents"],
    ["ai", "models", "/ai/models"],
    ["settings", "consoles", "/settings/consoles"],
    ["ai", "apps", "/connections/apps"],
    ["connections", "apps", "/connections/apps"],
    ["connections", "mcp", "/connections/mcp"],
    ["connections", "models", "/ai/models"],
    ["settings", "models", "/ai/models"],
    ["settings", "storage", "/settings/storage"],
    ["connections", "secrets", "/settings/secrets"],
    ["settings", "preferences", "/settings/preferences"],
  ] as const)("round trips %s with tab %s", (surface, settingsTab, path) => {
    expect(
      buildViewPath({
        surface,
        settingsTab,
        threadId: null,
        memoriesTab: "map",
      })
    ).toBe(path)
    expect(parsePathToView(path).surface).toBe(path.split("/")[1])
  })
})

describe("browser view routes", () => {
  it("round trips the persistent browser surface", () => {
    expect(parsePathToView("/browser")).toMatchObject({ surface: "browser" })
    expect(
      buildViewPath({
        surface: "browser",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      })
    ).toBe("/browser")
  })
})

describe("V2 primary destination routes", () => {
  it.each([
    ["/friends", "friends"],
    ["/files", "files"],
    ["/temporary", "temporary"],
    ["/search", "temporary"],
    ["/files/tasks", "agent-tasks"],
    ["/agents", "agent-tasks"],
    ["/chat/archive", "archived"],
    ["/settings/archived", "archived"],
    ["/settings/friends", "friends"],
  ] as const)("parses %s as the %s surface", (path, surface) => {
    expect(parsePathToView(path)).toMatchObject({ surface })
  })

  it.each([
    ["friends", "/friends"],
    ["files", "/files"],
    ["temporary", "/temporary"],
    ["agent-tasks", "/files/tasks"],
    ["archived", "/chat/archive"],
  ] as const)("builds the %s surface path", (surface, path) => {
    expect(
      buildViewPath({
        surface,
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      })
    ).toBe(path)
  })

  it.each(["/code", "/code/", "/tasks"])(
    "parses %s as Ditto Code mode",
    (path) => {
      expect(parsePathToView(path)).toMatchObject({
        surface: "agent-tasks",
        codeView: true,
      })
    }
  )

  it("keeps the Tasks folder distinct from Code mode", () => {
    expect(parsePathToView("/files/tasks").codeView).toBeUndefined()
    const base = {
      surface: "agent-tasks",
      threadId: null,
      settingsTab: "general",
      memoriesTab: "map",
    } as const
    expect(buildViewPath({ ...base, agentTasksView: "code" })).toBe("/code")
    expect(buildViewPath({ ...base, agentTasksView: "tasks" })).toBe(
      "/files/tasks"
    )
  })

  it.each([
    ["/files/memories", "subjects"],
    ["/files/graph", "map"],
    ["/files/insights", "insights"],
    ["/files/about-you", "facts"],
  ] as const)("parses %s inside Files", (path, memoriesTab) => {
    expect(parsePathToView(path)).toMatchObject({
      surface: "memories",
      memoriesTab,
    })
  })

  it.each([
    ["subjects", "/files/memories"],
    ["map", "/files/graph"],
    ["insights", "/files/insights"],
    ["facts", "/files/about-you"],
  ] as const)("builds the nested Files path for %s", (memoriesTab, path) => {
    expect(
      buildViewPath({
        surface: "memories",
        threadId: null,
        settingsTab: "general",
        memoriesTab,
      })
    ).toBe(path)
  })

  it("keeps old Memories links readable before canonicalizing them", () => {
    expect(parsePathToView("/memories/map")).toMatchObject({
      surface: "memories",
      memoriesTab: "map",
    })
  })
})
