import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { beforeEach, describe, expect, it } from "vitest"
import {
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  activeSubjectData,
  agentTasksReturnSurface,
  autoOpenBrowser,
  browserOpen,
  closeBrowser,
  filesReturnSurface,
  getLastNavigationSpaceTab,
  mainSurface,
  memoriesTab,
  normalizeSettingsSurfaceTab,
  rearmBrowserAutoOpen,
  requestAgentTasks,
  requestAI,
  requestArchive,
  requestBrowser,
  requestConnections,
  requestedFilesNavigation,
  requestedFilesWorkspaceId,
  requestFiles,
  requestFriends,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestSubjectView,
  requestTemporaryChats,
  returnFromAgentTasks,
  returnFromFiles,
  returnFromSettings,
  setActiveSubject,
  setMainSurface,
  setMemoriesTab,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"

const resetHomeScreen = () => {
  setMainSurface("new-chat")
  setActiveSubject(null)
  setSettingsSurfaceTab("general")
  requestSettings()
  returnFromSettings()
  requestFiles()
  returnFromFiles()
  requestAgentTasks()
  returnFromAgentTasks()
}

describe("useHomeScreen settings navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
  })
  it("abandons an unsent thread on navigation and does not restore it on return", () => {
    requestNewChat()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    requestNewChat()
    expect(pendingAgentThread()?.agentId).toBe("research")
    requestSettings()
    expect(pendingAgentThread()).toBeNull()
    returnFromSettings()
    expect(mainSurface()).toBe("new-chat")
    expect(pendingAgentThread()).toBeNull()
  })

  it("returns from settings to the surface that opened it", () => {
    requestFiles()
    requestSettings()
    expect(mainSurface()).toBe("settings")

    returnFromSettings()
    expect(mainSurface()).toBe("files")

    requestNewChat()
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("new-chat")

    setMainSurface("chat")
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("chat")

    requestSubjectView({ id: "subject-1", name: "Subject" })
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("memories")
    expect(activeSubjectData()?.id).toBe("subject-1")
  })

  it("opens a full subject from the Library surface", () => {
    requestFiles()
    const subject = { id: "library-subject", name: "Project notes" }
    requestSubjectView(subject)
    expect(mainSurface()).toBe("memories")
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("clears retained selection on an explicit entry and keeps a newly requested subject", () => {
    const subject = { id: "library-subject", name: "Project notes" }
    requestSubjectView(subject)
    requestFiles()
    expect(activeSubjectData()).toEqual(subject)
    requestMemories()
    expect(mainSurface()).toBe("memories")
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toBeNull()
    requestNewChat()
    requestSubjectView(subject)
    expect(mainSurface()).toBe("memories")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("preserves the selected subject through Graph and back to Subjects", () => {
    const subject = { id: "selected", name: "Subject being read" }
    requestSubjectView(subject)
    setMemoriesTab("map")
    requestMemories()
    expect(activeSubjectData()).toEqual(subject)
    setMemoriesTab("subjects")
    requestMemories()
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("keeps the original return target when settings is requested twice", () => {
    requestFiles()
    requestSettings()
    requestSettings()

    returnFromSettings()
    expect(mainSurface()).toBe("files")
  })

  it("normalizes legacy settings tab aliases", () => {
    expect(normalizeSettingsSurfaceTab("usage")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("billing")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("api-keys")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("hippius")).toBe("storage")
    expect(normalizeSettingsSurfaceTab("private-storage")).toBe("storage")
    expect(normalizeSettingsSurfaceTab("account")).toBe("general")
    expect(normalizeSettingsSurfaceTab("keyboard")).toBe("keyboard")
    expect(normalizeSettingsSurfaceTab("instructions")).toBe("instructions")
    expect(normalizeSettingsSurfaceTab("groups")).toBe("groups")
    expect(normalizeSettingsSurfaceTab("graphs")).toBe("groups")
    expect(normalizeSettingsSurfaceTab("secrets")).toBe("secrets")
    expect(normalizeSettingsSurfaceTab("unknown")).toBeNull()
  })

  it("redirects the retired Automations + Recipes tabs to Workflows", () => {
    // Consolidated into one "Workflows" tab; old deep links (incl. the in-chat
    // Apply cards' /settings/... paths) must still resolve.
    expect(normalizeSettingsSurfaceTab("automations")).toBe("workflows")
    expect(normalizeSettingsSurfaceTab("recipes")).toBe("workflows")
    expect(normalizeSettingsSurfaceTab("workflows")).toBe("workflows")
  })

  it("redirects the removed Code Mode tab to Apps", () => {
    expect(normalizeSettingsSurfaceTab("code-mode")).toBe("apps")
    expect(normalizeSettingsSurfaceTab("code-mode-docs")).toBe("apps")
  })

  it("sends the retired org and developer tabs to the consoles page", () => {
    expect(normalizeSettingsSurfaceTab("consoles")).toBe("consoles")
    for (const tab of ["developer", "companies", "endpoints", "router"])
      expect(normalizeSettingsSurfaceTab(tab)).toBe("consoles")
  })
})

describe("useHomeScreen V2 primary navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
  })

  it("opens Friends and Temporary Chats as first-class surfaces", () => {
    requestFriends()
    expect(mainSurface()).toBe("friends")

    requestTemporaryChats()
    expect(mainSurface()).toBe("temporary")
  })

  it("returns from Settings to a V2 destination", () => {
    requestFriends()
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("friends")
  })
})

describe("useHomeScreen files navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
  })

  it("returns from files to the surface that opened it", () => {
    setMainSurface("chat")
    requestFiles()
    expect(mainSurface()).toBe("files")

    returnFromFiles()
    expect(mainSurface()).toBe("chat")

    requestNewChat()
    requestFiles()
    returnFromFiles()
    expect(mainSurface()).toBe("new-chat")

    requestMemories()
    requestFiles()
    returnFromFiles()
    expect(mainSurface()).toBe("memories")

    requestAgentTasks()
    requestFiles()
    returnFromFiles()
    expect(mainSurface()).toBe("agent-tasks")

    requestSettings()
    requestFiles()
    returnFromFiles()
    expect(mainSurface()).toBe("settings")
  })

  it("keeps the original return target when files is requested twice", () => {
    setMainSurface("chat")
    requestFiles()
    requestFiles()

    returnFromFiles()
    expect(mainSurface()).toBe("chat")
  })

  it("records an explicit initial workspace for files when provided", () => {
    requestFiles({ workspaceId: null })
    expect(requestedFilesWorkspaceId()).toBeNull()

    returnFromFiles()
    requestFiles({ workspaceId: "thread-1" })
    expect(requestedFilesWorkspaceId()).toBe("thread-1")

    returnFromFiles()
    requestFiles()
    expect(requestedFilesWorkspaceId()).toBeUndefined()
  })
})

describe("useHomeScreen browser navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
    closeBrowser()
    rearmBrowserAutoOpen()
  })

  it("opens and closes the browser independently from the main surface", () => {
    setMainSurface("chat")
    requestBrowser()
    expect(browserOpen()).toBe(true)
    expect(mainSurface()).toBe("chat")

    setMainSurface("settings")
    expect(browserOpen()).toBe(true)

    closeBrowser()
    expect(browserOpen()).toBe(false)
    expect(mainSurface()).toBe("settings")
  })
})

describe("useHomeScreen tasks navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
  })

  it("does not make Tasks the parent of ordinary folder navigation", () => {
    requestFiles()
    requestAgentTasks()
    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    expect(mainSurface()).toBe("files")
    expect(filesReturnSurface()).not.toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({
      view: "list",
      workspaceId: null,
    })
  })

  it("returns from Tasks to the folder list instead of a retained editor", () => {
    requestFiles()
    requestAgentTasks()
    returnFromAgentTasks()
    expect(mainSurface()).toBe("files")
    expect(filesReturnSurface()).not.toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({ view: "list" })
  })

  it("keeps a task-output handoff nested and requests Projects explicitly", () => {
    requestAgentTasks()
    requestFiles({ view: "projects", workspaceId: "agent-9" })
    expect(filesReturnSurface()).toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({
      view: "projects",
      workspaceId: "agent-9",
    })
    returnFromFiles()
    expect(mainSurface()).toBe("agent-tasks")
  })

  it("returns from tasks to the surface that opened it", () => {
    requestFiles()
    requestAgentTasks()
    expect(mainSurface()).toBe("agent-tasks")
    expect(agentTasksReturnSurface()).toBe("files")

    returnFromAgentTasks()
    expect(mainSurface()).toBe("files")

    requestNewChat()
    requestAgentTasks()
    returnFromAgentTasks()
    expect(mainSurface()).toBe("new-chat")
  })

  it("keeps the original return target when tasks is requested twice", () => {
    requestFiles()
    requestAgentTasks()
    requestAgentTasks()

    returnFromAgentTasks()
    expect(mainSurface()).toBe("files")
  })
})

describe("useHomeScreen browser auto-open", () => {
  beforeEach(() => {
    closeBrowser()
    rearmBrowserAutoOpen()
  })

  it("opens the browser for an agent-driven browser tool call", () => {
    autoOpenBrowser()
    expect(browserOpen()).toBe(true)
  })

  it("stops reopening once the user closes it, until their next turn", () => {
    autoOpenBrowser()
    closeBrowser()
    expect(browserOpen()).toBe(false)

    autoOpenBrowser()
    expect(browserOpen()).toBe(false)

    rearmBrowserAutoOpen()
    autoOpenBrowser()
    expect(browserOpen()).toBe(true)
  })

  it("always honors an explicit request, even while suppressed", () => {
    autoOpenBrowser()
    closeBrowser()
    requestBrowser()
    expect(browserOpen()).toBe(true)
  })
})

describe("configuration destination ownership", () => {
  beforeEach(() => {
    localStorage.clear()
    resetHomeScreen()
  })

  it.each([
    ["agents", "ai"],
    ["workflows", "ai"],
    ["models", "ai"],
    ["apps", "connections"],
    ["mcp", "connections"],
    ["storage", "connections"],
    ["general", "settings"],
    ["preferences", "settings"],
    ["friends", "friends"],
    ["archived", "archived"],
  ] as const)("opens legacy %s requests in %s", (tab, surface) => {
    setSettingsSurfaceTab(tab)
    requestSettings()
    expect(mainSurface()).toBe(surface)
  })

  it("remembers each space independently", () => {
    requestSettings("preferences")
    requestAI("models")
    requestConnections("storage")
    expect(getLastNavigationSpaceTab("settings")).toBe("preferences")
    expect(getLastNavigationSpaceTab("ai")).toBe("models")
    expect(getLastNavigationSpaceTab("connections")).toBe("storage")
    requestAI()
    expect(settingsSurfaceTab()).toBe("models")
  })

  it("rejects obsolete stored Settings ownership and cross-space requests", () => {
    localStorage.setItem("settings:lastTab", "apps")
    expect(getLastNavigationSpaceTab("settings")).toBe("general")
    requestAI("storage")
    expect(settingsSurfaceTab()).toBe("agents")
    expect(mainSurface()).toBe("ai")
  })

  it("returns to the preceding configuration space and its selected tab", () => {
    requestFiles()
    requestAI()
    requestConnections("mcp")
    requestSettings("general")
    returnFromSettings()
    expect(mainSurface()).toBe("connections")
    expect(settingsSurfaceTab()).toBe("mcp")
    requestArchive()
    expect(mainSurface()).toBe("archived")
  })
})

it("opens the Memories directory after a Files selection survives through Chat", () => {
  requestFiles()
  const subject = { id: "files-selection", name: "Old Files subject" }
  setActiveSubject(subject)
  requestNewChat()
  expect(activeSubjectData()).toEqual(subject)
  requestMemories()
  expect(mainSurface()).toBe("memories")
  expect(activeSubjectData()).toBeNull()
  requestSubjectView({ id: "fresh-subject", name: "Fresh explicit subject" })
  expect(activeSubjectData()?.id).toBe("fresh-subject")
})
it.each([false, true])(
  "preserves selected subject until the explicit directory leave is approved (%s)",
  async (allowed) => {
    requestFiles()
    const subject = { id: "guarded-subject", name: "Guarded subject" }
    setActiveSubject(subject)
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      requestMemories()
      expect(mainSurface()).toBe("files")
      expect(activeSubjectData()).toEqual(subject)
      resolve(allowed)
      await pending
      await Promise.resolve()
      expect(mainSurface()).toBe(allowed ? "memories" : "files")
      expect(activeSubjectData()).toEqual(allowed ? null : subject)
    } finally {
      unregister()
      setActiveSubject(null)
    }
  }
)
