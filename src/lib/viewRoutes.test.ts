import { describe, expect, it } from "vitest"
import {
  buildViewPath,
  buildViewUrl,
  isAppOrMessagingUrl,
  isDefaultHomeLaunch,
  isKnownViewPath,
  parsePathToView,
} from "./viewRoutes"
import { redactAnalyticsPath } from "./analyticsPrivacy"
import { SETTINGS_TABS } from "./navigationSpaces"
import { FILE_CATEGORIES } from "@/components/files/filesState"

describe("ordinary chat launch", () => {
  it.each([
    "/",
    "/?shell=v2",
    "/?snapshotTheme=light",
    "/chat",
    "/chat/",
    "/chat?snapshotTheme=light",
  ])("accepts %s", (path) => {
    expect(isDefaultHomeLaunch(new URL(path, "https://app.test"))).toBe(true)
  })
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
    expect(isDefaultHomeLaunch(new URL(path, "https://app.test"))).toBe(false)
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
    "/customize",
    "/customize/models",
    "/memories",
    "/code",
    "/tasks",
    "/agents",
    "/automations/code-mode",
  ])("owns %s", (path) => {
    expect(isKnownViewPath(path)).toBe(true)
  })

  it.each([
    "/files/memories/qa-missing-topic",
    "/files/memories/a/b",
    "/files/graph/x",
    "/files/about-you/x",
  ])("does not own the memory sub-path %s (DITTO-3823)", (path) => {
    expect(isKnownViewPath(path)).toBe(false)
  })

  it.each(FILE_CATEGORIES)(
    "rejects nested paths under /files/$id but preserves artifact links",
    ({ id }) => {
      const folder = `/files/${id}/`
      expect(isKnownViewPath(folder)).toBe(true)
      expect(
        parsePathToView(folder, "?artifact=doc-1&owner=main")
      ).toMatchObject({
        surface: "files",
        filesCategory: id,
        artifactId: "doc-1",
        ownerAgentId: "main",
      })
      expect(isKnownViewPath(`${folder}missing-document`)).toBe(false)
    }
  )

  it("reads the open folder on the Folders tab only (DITTO-5359)", () => {
    const search = "?folder=Work%2F2026"
    expect(parsePathToView("/files/folders", search)).toMatchObject({
      filesCategory: "folders",
      filesFolder: "Work/2026",
    })
    expect(
      parsePathToView("/files/folders", "?folder=Work%2F")?.filesFolder
    ).toBe("Work")
    expect(parsePathToView("/files/folders")?.filesFolder).toBeNull()
    expect(parsePathToView("/files/docs", search)?.filesFolder).toBeNull()
  })

  it("does not own a task sub-path (DITTO-4205)", () => {
    expect(isKnownViewPath("/files/tasks/nope-task")).toBe(false)
    expect(isKnownViewPath("/files/tasks/")).toBe(true)
  })

  it.each(["/files/memories", "/files/memories/", "/files/all", "/files"])(
    "still owns %s",
    (path) => {
      expect(isKnownViewPath(path)).toBe(true)
    }
  )

  it.each([
    "/settings/nope-tab",
    "/settings/nope-tab/x",
    "/files/nope-folder",
    "/files/nope-folder/x",
  ])("does not own the unknown tab or folder %s (DITTO-4210)", (path) => {
    expect(isKnownViewPath(path)).toBe(false)
  })

  it.each([
    "/settings",
    "/settings/",
    ...SETTINGS_TABS.map((tab) => `/settings/${tab}`),
    // Renamed or moved tabs keep opening the page that replaced them.
    "/settings/account",
    "/settings/friends",
    "/settings/archived",
    "/settings/billing",
    "/settings/api-keys",
    "/settings/graphs",
    "/settings/recipes",
    "/settings/memory",
    "/settings/chats",
    "/settings/apps/slack",
    ...FILE_CATEGORIES.map(({ id }) => `/files/${id}`),
    "/files/tasks",
    "/files/insights",
    // Retired Customize links never dead-end.
    "/ai/unknown",
    "/customize/unknown",
    "/connections/unknown",
  ])("still owns %s (DITTO-4210)", (path) => {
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
  it("builds the Spaces & sharing path under Settings", () => {
    expect(
      buildViewPath({
        surface: "settings",
        threadId: null,
        settingsTab: "groups",
        memoriesTab: "map",
      })
    ).toBe("/settings/groups")
  })

  it.each(["dittos", "groups", "graphs"])(
    "opens the Dittos tab through %s",
    (path) => {
      expect(parsePathToView(`/settings/${path}`)).toMatchObject({
        surface: "settings",
        settingsTab: "groups",
      })
    }
  )

  it("maps the legacy Graphs path to the Groups tab", () => {
    expect(parsePathToView("/settings/graphs")).toMatchObject({
      surface: "settings",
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

describe("retired Customize URLs open Settings (DITTO-2472)", () => {
  it.each([
    // A bare prefix opens the page it used to open first.
    ["/ai", "instructions"],
    ["/ai/", "instructions"],
    ["/customize", "instructions"],
    ["/customize/", "instructions"],
    ["/connections", "apps"],
    ["/ai/agents", "agents"],
    ["/ai/models", "models"],
    ["/customize/models", "models"],
    ["/customize/workflows", "workflows"],
    ["/customize/apps", "apps"],
    ["/ai/router", "consoles"],
    ["/ai/endpoints", "consoles"],
    ["/ai/unknown", "instructions"],
    ["/customize/unknown", "instructions"],
    ["/ai/apps", "apps"],
    ["/connections/mcp", "mcp"],
    // Connecting Ditto into other apps is its own page (DITTO-2524).
    ["/settings/ditto-mcp", "ditto-mcp"],
    ["/settings/mcp-keys", "ditto-mcp"],
    // Secrets and Private storage moved to Settings (DITTO-2126).
    ["/connections/storage", "storage"],
    ["/connections/secrets", "secrets"],
    ["/settings/private-storage", "storage"],
    // Provider keys moved from Plans & usage to Models (DITTO-2127).
    ["/settings/api-keys", "models"],
    ["/settings/billing", "usage"],
    // The backend's reconnect link for personal chat connectors.
    ["/settings/chats", "apps"],
    ["/settings/app-store", "apps"],
    ["/settings/partner", "consoles"],
    ["/settings/admin", "consoles"],
    // Ditto Code lives under Models; Teleport has its own tab under Data controls.
    ["/connections/ditto-code", "ditto-code"],
    ["/connections/teleport", "teleport"],
    ["/customize/teleport", "teleport"],
    ["/settings/teleport", "teleport"],
    // Desktop-only On this computer page + aliases.
    ["/settings/local-computer", "local-computer"],
    ["/settings/this-computer", "local-computer"],
    ["/settings/on-this-computer", "local-computer"],
    ["/settings/desktop", "local-computer"],
    ["/connections/unknown", "apps"],
    ["/connections/models", "models"],
    ["/settings/models", "models"],
    ["/settings/apps", "apps"],
    ["/settings/preferences", "preferences"],
    ["/settings/account", "general"],
    ["/settings/general", "general"],
  ] as const)("opens %s as Settings → %s", (path, settingsTab) => {
    expect(parsePathToView(path)).toEqual({
      surface: "settings",
      settingsTab,
      threadId: null,
      memoriesTab: null,
    })
  })

  it.each([
    ["/ai/friends", "friends"],
    ["/customize/archived", "archived"],
  ] as const)("sends %s to its own page", (path, surface) => {
    expect(parsePathToView(path).surface).toBe(surface)
  })

  it.each([
    ["agents", "/settings/agents"],
    ["models", "/settings/models"],
    ["consoles", "/settings/consoles"],
    ["apps", "/settings/apps"],
    ["mcp", "/settings/mcp"],
    ["ditto-mcp", "/settings/ditto-mcp"],
    ["storage", "/settings/storage"],
    ["secrets", "/settings/secrets"],
    ["preferences", "/settings/preferences"],
    ["general", "/settings/account"],
  ] as const)("round trips tab %s through %s", (settingsTab, path) => {
    expect(
      buildViewPath({
        surface: "settings",
        settingsTab,
        threadId: null,
        memoriesTab: "map",
      })
    ).toBe(path)
    expect(parsePathToView(path)).toMatchObject({
      surface: "settings",
      settingsTab,
    })
  })

  it("canonicalizes every retired prefix to the /settings URL", () => {
    for (const legacy of [
      "/ai/models",
      "/connections/mcp",
      "/customize/agents",
    ]) {
      const view = parsePathToView(legacy)
      const canonical = buildViewPath({
        surface: view.surface,
        threadId: null,
        settingsTab: view.settingsTab ?? "general",
        memoriesTab: "map",
      })
      expect(canonical).toMatch(/^\/settings\//)
      // Canonical is a fixed point, so the redirect cannot loop.
      expect(parsePathToView(canonical)).toEqual(view)
    }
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

  it("round trips To-dos as a surface of its own", () => {
    expect(isKnownViewPath("/todos")).toBe(true)
    expect(parsePathToView("/todos", "?issue=LIFE-2").surface).toBe("todos")
    expect(
      buildViewPath({
        surface: "todos",
        threadId: null,
        settingsTab: "general",
        memoriesTab: "map",
      })
    ).toBe("/todos")
  })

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
    ["/files/decisions", "decisions"],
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
    ["decisions", "/files/decisions"],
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

  it("preserves new-chat on root while mapping legacy /chats and unknown paths to chat", () => {
    expect(parsePathToView("/")).toMatchObject({
      surface: "new-chat",
      threadId: null,
    })
    expect(parsePathToView("/chats")).toMatchObject({
      surface: "chat",
      threadId: null,
    })
    expect(parsePathToView("/unknown-route")).toMatchObject({
      surface: "chat",
      threadId: null,
    })
  })
})

describe("app-detail and messaging-app view routes", () => {
  it.each([
    "/apps",
    "/apps/slack",
    "/messages/googlemessages",
    "/messages/googlemessages/conv-1",
  ])("gates %s behind FLAG_APP_PAGE_URLS", (path) => {
    expect(isKnownViewPath(path)).toBe(false)
    expect(isKnownViewPath(path, { appPageUrls: true })).toBe(true)
    expect(isAppOrMessagingUrl(path)).toBe(true)
  })

  it("ignores app-detail, messaging, and sidebar URL parsing when appPageUrls is off", () => {
    expect(parsePathToView("/apps/slack", "?sidebar=closed")).toEqual({
      surface: "chat",
      threadId: null,
      settingsTab: null,
      memoriesTab: null,
    })
    expect(
      parsePathToView("/messages/slack/sess-1", "?source=cloud&sidebar=closed")
    ).toEqual({
      surface: "chat",
      threadId: null,
      settingsTab: null,
      memoriesTab: null,
    })
    expect(
      parsePathToView("/settings/apps/slack", "?connection=c1&sidebar=closed")
    ).toEqual({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: null,
    })
  })

  it("round-trips an app-detail page URL with connection and sidebar state", () => {
    const built = buildViewUrl({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: "map",
      appDetail: { appId: "__github", connectionId: "conn-1" },
      sidebarState: "closed",
    })
    expect(built).toBe("/settings/apps/github?connection=conn-1&sidebar=closed")
    const parsedUrl = new URL(built, "https://app.test")
    expect(
      parsePathToView(parsedUrl.pathname, parsedUrl.search, {
        appPageUrls: true,
      })
    ).toEqual({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: null,
      appDetail: { appId: "github", connectionId: "conn-1" },
      sidebarState: "closed",
    })
  })

  it("supports /apps/:appId alias while keeping reserved /apps/invite safe", () => {
    expect(
      parsePathToView("/apps/notion", "?sidebar=open", { appPageUrls: true })
    ).toEqual({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: null,
      appDetail: { appId: "notion", connectionId: null },
      sidebarState: "open",
    })
    expect(parsePathToView("/apps/invite", "", { appPageUrls: true })).toEqual({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: null,
    })
    expect(
      parsePathToView("/settings/apps/invite", "", { appPageUrls: true })
    ).toEqual({
      surface: "settings",
      threadId: null,
      settingsTab: "apps",
      memoriesTab: null,
    })
  })

  it("round-trips a local messaging-app selected chat URL with connection, source, and sidebar state", () => {
    const built = buildViewUrl({
      surface: "new-chat",
      threadId: null,
      settingsTab: "general",
      memoriesTab: "map",
      messagingApp: {
        provider: "googlemessages",
        conversationId: "conv-101",
        connectionId: "acct-gm-1",
        source: "local",
      },
      sidebarState: "open",
    })
    expect(built).toBe(
      "/messages/googlemessages/conv-101?connection=acct-gm-1&source=local&sidebar=open"
    )
    const parsedUrl = new URL(built, "https://app.test")
    expect(
      parsePathToView(parsedUrl.pathname, parsedUrl.search, {
        appPageUrls: true,
      })
    ).toEqual({
      surface: "chat",
      threadId: null,
      settingsTab: null,
      memoriesTab: null,
      messagingApp: {
        provider: "googlemessages",
        conversationId: "conv-101",
        connectionId: "acct-gm-1",
        source: "local",
      },
      sidebarState: "open",
    })
  })

  it("preserves source=cloud when round-tripping a cloud messaging-app chat URL", () => {
    const built = buildViewUrl({
      surface: "chat",
      threadId: "sess-slack-1",
      settingsTab: "general",
      memoriesTab: "map",
      messagingApp: {
        provider: "slack",
        conversationId: "sess-slack-1",
        connectionId: "conn-slack-1",
        source: "cloud",
      },
      sidebarState: "closed",
    })
    expect(built).toBe(
      "/messages/slack/sess-slack-1?connection=conn-slack-1&source=cloud&sidebar=closed"
    )
    const parsedUrl = new URL(built, "https://app.test")
    expect(
      parsePathToView(parsedUrl.pathname, parsedUrl.search, {
        appPageUrls: true,
      })
    ).toEqual({
      surface: "chat",
      threadId: null,
      settingsTab: null,
      memoriesTab: null,
      messagingApp: {
        provider: "slack",
        conversationId: "sess-slack-1",
        connectionId: "conn-slack-1",
        source: "cloud",
      },
      sidebarState: "closed",
    })
  })

  it("normalizes provider aliases and marks unknown messaging providers for fallback", () => {
    expect(
      parsePathToView("/messages/google-messages/conv-7", "", {
        appPageUrls: true,
      })
    ).toMatchObject({
      surface: "chat",
      messagingApp: {
        provider: "googlemessages",
        conversationId: "conv-7",
        connectionId: null,
        source: null,
      },
    })
    expect(
      parsePathToView("/messages/not-real/conv-7", "", { appPageUrls: true })
    ).toEqual({
      surface: "chat",
      threadId: null,
      settingsTab: null,
      memoriesTab: null,
      messagingAppInvalid: true,
    })
  })

  it("redacts messaging and app-detail parameters in analytics paths", () => {
    expect(redactAnalyticsPath("/messages/googlemessages/conv-101")).toBe(
      "/messages/:provider/:id"
    )
    expect(redactAnalyticsPath("/settings/apps/slack")).toBe(
      "/settings/apps/:app"
    )
    expect(redactAnalyticsPath("/apps/slack")).toBe("/apps/:app")
    expect(redactAnalyticsPath("/apps/invite/secret-token")).toBe(
      "/apps/invite/:token"
    )
  })
})
