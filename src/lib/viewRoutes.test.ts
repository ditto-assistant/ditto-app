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
  it("builds the canonical Dittos settings path", () => {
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
    expect(parsePathToView("/ai/router")).toMatchObject({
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
  ] as const)("parses %s as the %s surface", (path, surface) => {
    expect(parsePathToView(path)).toMatchObject({ surface })
  })

  it.each([
    ["friends", "/friends"],
    ["files", "/files"],
    ["temporary", "/temporary"],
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

  it.each([
    ["/files/memories", "subjects"],
    ["/files/graph", "map"],
    ["/files/insights", "insights"],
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

describe("navigation space ownership", () => {
  it.each([
    ["agents", "/ai/agents"],
    ["workflows", "/ai/workflows"],
    ["groups", "/ai/groups"],
    ["models", "/ai/models"],
    ["endpoints", "/ai/router"],
    ["apps", "/connections/apps"],
    ["mcp", "/connections/mcp"],
    ["ditto-code", "/connections/ditto-code"],
    ["teleport", "/connections/teleport"],
    ["storage", "/connections/storage"],
    ["secrets", "/connections/secrets"],
    ["friends", "/friends"],
    ["archived", "/chat/archive"],
  ] as const)(
    "canonicalizes the legacy %s page without losing its content",
    (tab, path) => {
      const parsed = parsePathToView(`/settings/${tab}`)
      expect(
        buildViewPath({
          ...parsed,
          settingsTab: parsed.settingsTab ?? tab,
          memoriesTab: "map",
        })
      ).toBe(path)
      expect(parsePathToView(path)).toMatchObject({
        surface: parsed.surface,
        settingsTab: parsed.settingsTab,
      })
    }
  )

  it.each([
    ["/ai", "ai", "agents"],
    ["/ai/unknown", "ai", "agents"],
    ["/ai/apps", "ai", "agents"],
    ["/connections", "connections", "apps"],
    ["/connections/models", "connections", "apps"],
  ] as const)(
    "keeps %s within its own destination",
    (path, surface, settingsTab) => {
      expect(parsePathToView(path)).toMatchObject({ surface, settingsTab })
    }
  )

  it("reserves the archive route without confusing it with a thread", () => {
    expect(parsePathToView("/chat/archive")).toMatchObject({
      surface: "archived",
      threadId: null,
    })
    expect(parsePathToView("/chat/thread-archive")).toMatchObject({
      surface: "chat",
      threadId: "thread-archive",
    })
  })

  it("keeps Tasks in Folders and accepts the old agent-tasks URL", () => {
    expect(parsePathToView("/agents").surface).toBe("agent-tasks")
    expect(parsePathToView("/files/tasks").surface).toBe("agent-tasks")
    expect(
      buildViewPath({
        surface: "agent-tasks",
        threadId: null,
        settingsTab: "agents",
        memoriesTab: "map",
      })
    ).toBe("/files/tasks")
  })
})
