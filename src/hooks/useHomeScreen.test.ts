import { flush } from "solid-js"
import {
  secretFormRequest,
  setSecretFormRequest,
} from "@/lib/secretFormRequest"
import {
  activeGroupChatId,
  clearActiveGroupChat,
  selectGroupChat,
} from "@/lib/groupChatState"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { surfaceNavigationRequests } from "@/lib/surfaceNavigation"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  activeSubjectData,
  agentTasksReturnSurface,
  autoOpenBrowser,
  browserMinimized,
  browserOpen,
  browserUserControl,
  closeBrowser,
  filesReturnSurface,
  getLastSettingsTab,
  mainSurface,
  memoriesTab,
  normalizeSettingsSurfaceTab,
  rearmBrowserAutoOpen,
  requestAgentTasks,
  requestArchive,
  requestAutomations,
  requestBrowser,
  requestedBrowserSession,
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
  setBrowserMinimized,
  setMainSurface,
  setMemoriesTab,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"

const resetHomeScreen = () => {
  setMainSurface("new-chat")
  flush()
  setActiveSubject(null)
  flush()
  setSettingsSurfaceTab("general")
  flush()
  requestSettings()
  flush()
  returnFromSettings()
  flush()
  requestFiles()
  flush()
  returnFromFiles()
  flush()
  requestAgentTasks()
  flush()
  returnFromAgentTasks()
  flush()
}

describe("useHomeScreen settings navigation", () => {
  it("cancels an unconsumed secure-form request on leaving Settings", () => {
    requestSettings("secrets")
    flush()
    setSecretFormRequest({ userId: "qa-owner", provider: "discord" })
    flush()
    expect(secretFormRequest()?.userId).toBe("qa-owner")
    returnFromSettings()
    flush()
    expect(secretFormRequest()).toBeUndefined()
    requestSettings("secrets")
    flush()
    expect(secretFormRequest()).toBeUndefined()
  })

  beforeEach(() => {
    resetHomeScreen()
    flush()
  })
  it("abandons an unsent thread on navigation and does not restore it on return", () => {
    requestNewChat()
    flush()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    requestNewChat()
    flush()
    expect(pendingAgentThread()?.agentId).toBe("research")
    requestSettings()
    flush()
    expect(pendingAgentThread()).toBeNull()
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("new-chat")
    expect(pendingAgentThread()).toBeNull()
  })

  it("opens the tab set just before requestSettings(), not the previous one", () => {
    // Connector OAuth return, Quick Search and upgrade links all set a tab
    // and then call requestSettings() in the same tick, before any flush.
    setSettingsSurfaceTab("general")
    flush()
    for (const tab of ["apps", "usage", "preferences"] as const) {
      setSettingsSurfaceTab(tab)
      requestSettings()
      flush()
      expect(settingsSurfaceTab()).toBe(tab)
    }
  })

  it("returns from settings to the surface that opened it", () => {
    requestFiles()
    flush()
    requestSettings()
    flush()
    expect(mainSurface()).toBe("settings")

    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("files")

    requestNewChat()
    flush()
    requestSettings()
    flush()
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("new-chat")

    setMainSurface("chat")
    flush()
    requestSettings()
    flush()
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("chat")

    requestSubjectView({ id: "subject-1", name: "Subject" })
    flush()
    requestSettings()
    flush()
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("memories")
    expect(activeSubjectData()?.id).toBe("subject-1")
  })

  it("opens a full subject from the Library surface", () => {
    requestFiles()
    flush()
    const subject = { id: "library-subject", name: "Project notes" }
    requestSubjectView(subject)
    flush()
    expect(mainSurface()).toBe("memories")
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("clears retained selection on an explicit entry and keeps a newly requested subject", () => {
    const subject = { id: "library-subject", name: "Project notes" }
    requestSubjectView(subject)
    flush()
    requestFiles()
    flush()
    expect(activeSubjectData()).toEqual(subject)
    requestMemories()
    flush()
    expect(mainSurface()).toBe("memories")
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toBeNull()
    requestNewChat()
    flush()
    requestSubjectView(subject)
    flush()
    expect(mainSurface()).toBe("memories")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("preserves the selected subject through Graph and back to Subjects", () => {
    const subject = { id: "selected", name: "Subject being read" }
    requestSubjectView(subject)
    flush()
    setMemoriesTab("map")
    flush()
    requestMemories()
    flush()
    expect(activeSubjectData()).toEqual(subject)
    setMemoriesTab("subjects")
    flush()
    requestMemories()
    flush()
    expect(memoriesTab()).toBe("subjects")
    expect(activeSubjectData()).toEqual(subject)
  })

  it("keeps the original return target when settings is requested twice", () => {
    requestFiles()
    flush()
    requestSettings()
    flush()
    requestSettings()
    flush()

    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("files")
  })

  // Friends and Archive are pages of their own, so neither can be the active
  // tab while the Settings surface is showing (DITTO-2472, review on #3934):
  // every way of selecting one from Settings moves to its own surface.
  it.each(["friends", "archived"] as const)(
    "never keeps %s active on the Settings surface",
    (tab) => {
      setMainSurface("chat")
      flush()
      requestSettings("models")
      flush()
      expect(mainSurface()).toBe("settings")
      requestSettings(tab)
      flush()
      expect(mainSurface()).toBe(tab)
      requestSettings("models")
      flush()
      expect(mainSurface()).toBe("settings")
      // A Settings panel that selects the tab directly is routed out too.
      setSettingsSurfaceTab(tab)
      flush()
      expect(mainSurface()).toBe(tab)
    }
  )

  // Review on #3934: Friends and Archive are pages of their own, so a panel
  // selecting one must not make the next plain requestSettings() open it.
  it.each(["friends", "archived"] as const)(
    "opens a Settings page by default after a panel selected %s",
    (tab) => {
      setMainSurface("chat")
      flush()
      requestSettings("models")
      flush()
      setSettingsSurfaceTab(tab)
      flush()
      expect(mainSurface()).toBe(tab)
      requestSettings()
      flush()
      expect(mainSurface()).toBe("settings")
      expect(settingsSurfaceTab()).not.toBe(tab)
    }
  )

  it("normalizes legacy settings tab aliases", () => {
    expect(normalizeSettingsSurfaceTab("usage")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("billing")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("api-keys")).toBe("models")
    // Teleport is its own tab under Data controls; desktop aliases resolve to local-computer.
    expect(normalizeSettingsSurfaceTab("teleport")).toBe("teleport")
    expect(normalizeSettingsSurfaceTab("local-computer")).toBe("local-computer")
    expect(normalizeSettingsSurfaceTab("this-computer")).toBe("local-computer")
    expect(normalizeSettingsSurfaceTab("on-this-computer")).toBe(
      "local-computer"
    )
    expect(normalizeSettingsSurfaceTab("desktop")).toBe("local-computer")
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
    flush()
  })

  it("opens Friends and Temporary Chats as first-class surfaces", () => {
    requestFriends()
    flush()
    expect(mainSurface()).toBe("friends")

    requestTemporaryChats()
    flush()
    expect(mainSurface()).toBe("temporary")
  })

  it("returns from Settings to a V2 destination", () => {
    requestFriends()
    flush()
    requestSettings()
    flush()
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("friends")
  })
})

describe("useHomeScreen files navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
    flush()
  })

  it("returns from files to the surface that opened it", () => {
    setMainSurface("chat")
    flush()
    requestFiles()
    flush()
    expect(mainSurface()).toBe("files")

    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("chat")

    requestNewChat()
    flush()
    requestFiles()
    flush()
    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("new-chat")

    requestMemories()
    flush()
    requestFiles()
    flush()
    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("memories")

    requestAgentTasks()
    flush()
    requestFiles()
    flush()
    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("agent-tasks")

    requestSettings()
    flush()
    requestFiles()
    flush()
    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("settings")
  })

  it("keeps the original return target when files is requested twice", () => {
    setMainSurface("chat")
    flush()
    requestFiles()
    flush()
    requestFiles()
    flush()

    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("chat")
  })

  it("records an explicit initial workspace for files when provided", () => {
    requestFiles({ workspaceId: null })
    flush()
    expect(requestedFilesWorkspaceId()).toBeNull()

    returnFromFiles()
    flush()
    requestFiles({ workspaceId: "thread-1" })
    flush()
    expect(requestedFilesWorkspaceId()).toBe("thread-1")

    returnFromFiles()
    flush()
    requestFiles()
    flush()
    expect(requestedFilesWorkspaceId()).toBeUndefined()
  })
})

describe("useHomeScreen browser navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
    flush()
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it("opens and closes the browser independently from the main surface", () => {
    setMainSurface("chat")
    flush()
    requestBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(mainSurface()).toBe("chat")

    setMainSurface("settings")
    flush()
    expect(browserOpen()).toBe(true)

    closeBrowser()
    flush()
    expect(browserOpen()).toBe(false)
    expect(mainSurface()).toBe("settings")
  })
})

describe("useHomeScreen tasks navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
    flush()
  })

  it("does not make Tasks the parent of ordinary folder navigation", () => {
    requestFiles()
    flush()
    requestAgentTasks()
    flush()
    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    flush()
    expect(mainSurface()).toBe("files")
    expect(filesReturnSurface()).not.toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({
      view: "list",
      workspaceId: null,
    })
  })

  it("returns from Tasks to the folder list instead of a retained editor", () => {
    requestFiles()
    flush()
    requestAgentTasks()
    flush()
    returnFromAgentTasks()
    flush()
    expect(mainSurface()).toBe("files")
    expect(filesReturnSurface()).not.toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({ view: "list" })
  })

  it("keeps a task-output handoff nested and requests Projects explicitly", () => {
    requestAgentTasks()
    flush()
    requestFiles({ view: "projects", workspaceId: "agent-9" })
    flush()
    expect(filesReturnSurface()).toBe("agent-tasks")
    expect(requestedFilesNavigation()).toMatchObject({
      view: "projects",
      workspaceId: "agent-9",
    })
    returnFromFiles()
    flush()
    expect(mainSurface()).toBe("agent-tasks")
  })

  it("returns from tasks to the surface that opened it", () => {
    requestFiles()
    flush()
    requestAgentTasks()
    flush()
    expect(mainSurface()).toBe("agent-tasks")
    expect(agentTasksReturnSurface()).toBe("files")

    returnFromAgentTasks()
    flush()
    expect(mainSurface()).toBe("files")

    requestNewChat()
    flush()
    requestAgentTasks()
    flush()
    returnFromAgentTasks()
    flush()
    expect(mainSurface()).toBe("new-chat")
  })

  it("keeps the original return target when tasks is requested twice", () => {
    requestFiles()
    flush()
    requestAgentTasks()
    flush()
    requestAgentTasks()
    flush()

    returnFromAgentTasks()
    flush()
    expect(mainSurface()).toBe("files")
  })
})

describe("useHomeScreen browser auto-open with nobody watching", () => {
  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    })
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it("idle chat with a ready computer never enters take-control by itself", () => {
    vi.useFakeTimers()
    closeBrowser()
    flush()
    rearmBrowserAutoOpen() // the user's last send from this tab
    flush()
    // Half an hour later, nobody has touched the tab.
    vi.setSystemTime(Date.now() + 30 * 60_000)

    // A turn this tab did not send hands back a live computer.
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(browserMinimized()).toBe(true)

    // More progress from that turn keeps it a pill, never the full window.
    autoOpenBrowser()
    autoOpenBrowser()
    flush()
    expect(browserMinimized()).toBe(true)

    window.dispatchEvent(new Event("pointerdown"))
    autoOpenBrowser()
    flush()
    expect(browserMinimized()).toBe(false)

    // After the user hands control back, it stays closed until they send.
    closeBrowser()
    flush()
    vi.setSystemTime(Date.now() + 20 * 60_000)
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(false)
  })

  it("opens minimized in a hidden tab even right after a send", () => {
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    })
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(browserMinimized()).toBe(true)
  })

  it("takes the screen again once the user is back in the tab", () => {
    vi.useFakeTimers()
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    vi.setSystemTime(Date.now() + 30 * 60_000)
    window.dispatchEvent(new Event("pointerdown"))
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(browserMinimized()).toBe(false)
  })
})

describe("useHomeScreen browser auto-open", () => {
  beforeEach(() => {
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
  })

  it("opens the browser for an agent-driven browser tool call", () => {
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
  })

  it("stops reopening once the user closes it, until their next turn", () => {
    autoOpenBrowser()
    flush()
    closeBrowser()
    flush()
    expect(browserOpen()).toBe(false)

    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(false)

    rearmBrowserAutoOpen()
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
  })

  it("always honors an explicit request, even while suppressed", () => {
    autoOpenBrowser()
    flush()
    closeBrowser()
    flush()
    requestBrowser()
    flush()
    expect(browserOpen()).toBe(true)
  })

  it("opens expanded when the composer only keeps focus after a send", () => {
    const textarea = document.createElement("textarea")
    document.body.appendChild(textarea)
    try {
      // After sending, the composer is empty but still focused: that is the
      // user waiting for the computer, not typing over it.
      textarea.focus()
      autoOpenBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(false)
    } finally {
      textarea.remove()
    }
  })

  it("opens minimized when autoOpenBrowser fires while the user is typing in the composer or the mobile keyboard is open", () => {
    const textarea = document.createElement("textarea")
    textarea.value = "drafting a reply"
    document.body.appendChild(textarea)
    try {
      textarea.focus()
      autoOpenBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(true)

      // Subsequent progress events while still typing keep it minimized.
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(true)

      // Once the user finishes typing, an idle follow-up auto-open expands it.
      textarea.blur()
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(false)

      // If the user starts typing again while it is auto-expanded, a follow-up auto-open yields by re-minimizing.
      textarea.focus()
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(true)

      // Explicit user restore while typing is respected by later auto-opens.
      setBrowserMinimized(false)
      flush()
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(false)

      // Manual minimize is respected on subsequent idle auto-opens.
      textarea.blur()
      setBrowserMinimized(true)
      flush()
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(true)

      // Explicit Take control (requestBrowser) always opens expanded immediately and stays expanded.
      textarea.focus()
      requestBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(false)
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(false)
    } finally {
      textarea.blur()
      textarea.remove()
    }

    // Soft-keyboard class alone (even without textarea focus) also opens minimized.
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    document.body.classList.add("ios-keyboard-open")
    try {
      autoOpenBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(true)
    } finally {
      document.body.classList.remove("ios-keyboard-open")
    }

    // Idle auto-open (no focus, no soft keyboard) opens expanded as usual.
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(browserMinimized()).toBe(false)

    // Focus inside the browser overlay with the soft keyboard open must NOT re-minimize.
    const overlay = document.createElement("section")
    overlay.setAttribute("data-main-surface", "browser")
    const overlayInput = document.createElement("input")
    overlay.appendChild(overlayInput)
    document.body.appendChild(overlay)
    document.body.classList.add("kb-open")
    try {
      overlayInput.focus()
      autoOpenBrowser()
      flush()
      expect(browserMinimized()).toBe(false)
    } finally {
      overlayInput.blur()
      overlay.remove()
      document.body.classList.remove("kb-open")
    }

    // Native date/time picker inputs do not open a text-entry keyboard and must not minimize auto-open.
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    const dateInput = document.createElement("input")
    dateInput.type = "date"
    document.body.appendChild(dateInput)
    try {
      dateInput.focus()
      autoOpenBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(false)
    } finally {
      dateInput.blur()
      dateInput.remove()
    }

    // Focused descendant inheriting editability from a contenteditable ancestor opens minimized.
    closeBrowser()
    flush()
    rearmBrowserAutoOpen()
    flush()
    const editorHost = document.createElement("div")
    editorHost.setAttribute("contenteditable", "true")
    const editorChild = document.createElement("span")
    editorChild.tabIndex = 0
    editorChild.textContent = "a draft in progress"
    editorHost.appendChild(editorChild)
    document.body.appendChild(editorHost)
    try {
      editorChild.focus()
      autoOpenBrowser()
      flush()
      expect(browserOpen()).toBe(true)
      expect(browserMinimized()).toBe(true)
    } finally {
      editorChild.blur()
      editorHost.remove()
    }
  })
})

describe("Settings is the one configuration surface (DITTO-2472)", () => {
  beforeEach(() => {
    localStorage.clear()
    resetHomeScreen()
    flush()
  })

  it.each([
    ["agents", "settings"],
    ["workflows", "settings"],
    ["models", "settings"],
    ["apps", "settings"],
    ["mcp", "settings"],
    ["ditto-code", "settings"],
    ["instructions", "settings"],
    ["groups", "settings"],
    ["storage", "settings"],
    ["secrets", "settings"],
    ["general", "settings"],
    ["preferences", "settings"],
    ["friends", "friends"],
    ["archived", "archived"],
  ] as const)("opens legacy %s requests in %s", (tab, surface) => {
    setSettingsSurfaceTab(tab)
    flush()
    requestSettings()
    flush()
    expect(mainSurface()).toBe(surface)
  })

  it("remembers the last Settings page, including a former Customize page", () => {
    requestSettings("preferences")
    flush()
    requestSettings("models")
    flush()
    expect(getLastSettingsTab()).toBe("models")
    returnFromSettings()
    flush()
    requestSettings()
    flush()
    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("models")
  })

  it("ignores Customize's retired per-space memory and unknown stored tabs", () => {
    localStorage.setItem("ai:lastTab", "models")
    localStorage.setItem("connections:lastTab", "mcp")
    localStorage.setItem("settings:lastTab", "not-a-tab")
    expect(getLastSettingsTab()).toBe("general")
    localStorage.setItem("settings:lastTab", "apps")
    expect(getLastSettingsTab()).toBe("apps")
  })

  it("returns to the chat after hopping across former Customize pages", () => {
    requestFiles()
    flush()
    requestSettings("instructions")
    flush()
    requestSettings("mcp")
    flush()
    requestSettings("general")
    flush()
    requestSettings("models")
    flush()
    returnFromSettings()
    flush()
    // Back from Settings never lands on another configuration page.
    expect(mainSurface()).toBe("files")
    requestArchive()
    flush()
    expect(mainSurface()).toBe("archived")
  })

  it("never returns to Settings itself, however often Back is pressed", () => {
    requestNewChat()
    flush()
    for (const tab of ["models", "apps", "general", "workflows"] as const) {
      requestSettings(tab)
      flush()
    }
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("new-chat")
    returnFromSettings()
    flush()
    expect(mainSurface()).toBe("new-chat")
  })
})

it("opens the Memories directory after a Files selection survives through Chat", () => {
  requestFiles()
  flush()
  const subject = { id: "files-selection", name: "Old Files subject" }
  setActiveSubject(subject)
  flush()
  requestNewChat()
  flush()
  expect(activeSubjectData()).toEqual(subject)
  requestMemories()
  flush()
  expect(mainSurface()).toBe("memories")
  expect(activeSubjectData()).toBeNull()
  requestSubjectView({ id: "fresh-subject", name: "Fresh explicit subject" })
  flush()
  expect(activeSubjectData()?.id).toBe("fresh-subject")
})
it.each([false, true])(
  "preserves selected subject until the explicit directory leave is approved (%s)",
  async (allowed) => {
    requestFiles()
    flush()
    const subject = { id: "guarded-subject", name: "Guarded subject" }
    setActiveSubject(subject)
    flush()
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
      flush()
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
      flush()
    }
  }
)

it.each([false, true])(
  "keeps the group chat until a guarded New chat is approved (%s)",
  async (allowed) => {
    setMainSurface("chat")
    flush()
    selectGroupChat("group:gc-1")
    flush()
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      requestNewChat()
      flush()
      expect(mainSurface()).toBe("chat")
      expect(activeGroupChatId()).toBe("group:gc-1")
      resolve(allowed)
      await pending
      await Promise.resolve()
      flush()
      expect(mainSurface()).toBe(allowed ? "new-chat" : "chat")
      expect(activeGroupChatId()).toBe(allowed ? null : "group:gc-1")
    } finally {
      unregister()
      clearActiveGroupChat()
      flush()
    }
  }
)

describe("useHomeScreen requested browser session lifecycle", () => {
  it("clears requestedBrowserSession on closeBrowser and bare requestBrowser", () => {
    const desktopSession = {
      id: "ditto-c-session1",
      viewUrl: "/api/v5/browser/sessions/ditto-c-session1/view/?ticket=t1",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestBrowser(desktopSession)
    flush()
    expect(browserOpen()).toBe(true)
    expect(requestedBrowserSession()?.id).toBe("ditto-c-session1")

    closeBrowser()
    flush()
    expect(browserOpen()).toBe(false)
    expect(requestedBrowserSession()).toBeUndefined()

    // Suppressed auto-open must not store a stale desktop session either.
    autoOpenBrowser(desktopSession)
    flush()
    expect(browserOpen()).toBe(false)
    expect(requestedBrowserSession()).toBeUndefined()

    // Bare autoOpenBrowser() clears any previously requested desktop session.
    rearmBrowserAutoOpen()
    flush()
    autoOpenBrowser(desktopSession)
    flush()
    expect(requestedBrowserSession()?.id).toBe("ditto-c-session1")

    // Repeated tool results with a fresh object (even with omitted mode) for the same session ID preserve signal identity.
    const repeatDesktopSession = {
      id: desktopSession.id,
      viewUrl: "/api/v5/browser/sessions/ditto-c-session1/view/?ticket=t2",
      page: desktopSession.page,
    }
    autoOpenBrowser(repeatDesktopSession)
    flush()
    expect(requestedBrowserSession()).toBe(desktopSession)

    autoOpenBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(requestedBrowserSession()).toBeUndefined()

    // Explicit bare requestBrowser opens without attaching to the old computer session.
    autoOpenBrowser(desktopSession)
    flush()
    expect(requestedBrowserSession()?.id).toBe("ditto-c-session1")

    requestBrowser()
    flush()
    expect(browserOpen()).toBe(true)
    expect(requestedBrowserSession()).toBeUndefined()

    closeBrowser()
    flush()
  })

  it("keeps control for the same computer, but not for one Ditto opens next", () => {
    const desktop = (id: string) => ({
      id,
      viewUrl: `/api/v5/browser/sessions/${id}/view/?ticket=t1`,
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    })
    rearmBrowserAutoOpen()
    requestBrowser(desktop("ditto-c-one"), { control: true })
    flush()
    autoOpenBrowser(desktop("ditto-c-one"))
    flush()
    expect(browserUserControl()).toBe(true)

    autoOpenBrowser(desktop("ditto-c-two"))
    flush()
    expect(browserUserControl()).toBe(false)

    closeBrowser()
    flush()
  })
})

it.each([true, false])(
  "announces a guard-deferred navigation only once it is approved (approved: %s, DITTO-3169)",
  async (allowed) => {
    requestFiles()
    flush()
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      const before = surfaceNavigationRequests()
      requestMemories()
      flush()
      // Waiting on the editor: nothing has navigated yet.
      expect(surfaceNavigationRequests()).toBe(before)
      resolve(allowed)
      await pending
      await Promise.resolve()
      flush()
      expect(mainSurface()).toBe(allowed ? "memories" : "files")
      expect(surfaceNavigationRequests()).toBe(before + (allowed ? 1 : 0))
    } finally {
      unregister()
    }
  }
)

it.each([
  ["Workflows", () => requestAutomations()],
  ["Settings → Friends", () => requestSettings("friends" as never)],
  ["Settings → Archive", () => requestSettings("archived" as never)],
])("announces a composite command once: %s", (_label, open) => {
  const before = surfaceNavigationRequests()
  open()
  flush()
  expect(surfaceNavigationRequests()).toBe(before + 1)
})
