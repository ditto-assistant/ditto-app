import { describe, expect, it } from "vitest"
import {
  buildViewPath,
  isDefaultChatLaunch,
  parsePathToView,
} from "./viewRoutes"

describe("ordinary chat launch", () => {
  it.each(["/", "/chat", "/chat/", "/?shell=v2", "/chat?snapshotTheme=light"])(
    "accepts %s",
    (path) => {
      expect(isDefaultChatLaunch(new URL(path, "https://app.test"))).toBe(true)
    }
  )
  it.each([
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

  it("builds the branded Router path for the endpoints tab", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "endpoints",
        memoriesTab: "map",
      })
    ).toBe("/ai/router")
  })

  it("parses the canonical Router path to the endpoints tab", () => {
    expect(parsePathToView("/settings/router")).toMatchObject({
      surface: "ai",
      settingsTab: "endpoints",
    })
  })

  it("redirects the legacy Endpoints path to the endpoints tab", () => {
    expect(parsePathToView("/settings/endpoints")).toMatchObject({
      surface: "ai",
      settingsTab: "endpoints",
    })
  })
})

describe("configuration navigation spaces", () => {
  it.each([
    ["/ai", "ai", "agents"],
    ["/ai/", "ai", "agents"],
    ["/ai/models", "ai", "models"],
    ["/ai/router", "ai", "endpoints"],
    ["/ai/unknown", "ai", "agents"],
    ["/ai/apps", "ai", "agents"],
    ["/connections", "connections", "apps"],
    ["/connections/mcp", "connections", "mcp"],
    ["/connections/storage", "connections", "storage"],
    ["/connections/unknown", "connections", "apps"],
    ["/connections/models", "connections", "apps"],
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
    ["ai", "endpoints", "/ai/router"],
    ["ai", "apps", "/ai/agents"],
    ["connections", "apps", "/connections/apps"],
    ["connections", "mcp", "/connections/mcp"],
    ["connections", "models", "/connections/apps"],
    ["settings", "models", "/ai/models"],
    ["settings", "storage", "/connections/storage"],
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
