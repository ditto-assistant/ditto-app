/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  rightPaneTab,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  mainSurface,
  requestAgentTasks,
  requestMainAgent,
  requestNewChat,
} from "@/hooks/useHomeScreen"
import {
  rememberSelectedAgentTask,
  requestAgentTask,
  selectedAgentTaskForScope,
  shouldAutoSelectAgentTask,
} from "./useAgentTaskNavigation"

describe("exact task navigation scope", () => {
  beforeEach(() => {
    sessionStorage.clear()
    requestMainAgent()
    setRightPaneTab("files")
    setRightSidebarOpen(false)
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it("opens an exact desktop task beside chat without replacing the chat surface", () => {
    requestAgentTask({ jobId: "job-shared", userId: "actor-a", kgID: "kg-1" })

    expect(mainSurface()).toBe("chat")
    expect(rightSidebarOpen()).toBe(true)
    expect(rightPaneTab()).toBe("agent-tasks")
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-shared")
    expect(selectedAgentTaskForScope("actor-a", "")).toBeUndefined()
    expect(selectedAgentTaskForScope("actor-b", "kg-1")).toBeUndefined()
  })

  it("keeps the full Tasks surface on a narrow viewport", () => {
    requestNewChat()
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: false,
    } as MediaQueryList)

    requestAgentTask({ jobId: "job-mobile", userId: "actor-a", kgID: "kg-1" })

    expect(mainSurface()).toBe("agent-tasks")
    expect(rightSidebarOpen()).toBe(false)
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-mobile")
  })

  it("keeps the canonical direct Tasks destination as a full surface", () => {
    requestAgentTasks()

    expect(mainSurface()).toBe("agent-tasks")
    expect(rightSidebarOpen()).toBe(false)
  })

  it("keeps independent selections across graph and account switches", () => {
    rememberSelectedAgentTask("actor-a", "kg-1", "job-a-shared")
    rememberSelectedAgentTask("actor-a", "", "job-a-main")
    rememberSelectedAgentTask("actor-b", "kg-1", "job-b-shared")

    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-a-shared")
    expect(selectedAgentTaskForScope("actor-a", "")).toBe("job-a-main")
    expect(selectedAgentTaskForScope("actor-b", "kg-1")).toBe("job-b-shared")
  })

  it("suppresses active job and workflow auto-selection while an exact request exists", () => {
    requestAgentTask({
      jobId: "requested-docx",
      userId: "actor-a",
      kgID: "kg-1",
    })

    // Both the running-workflow and running-job effects use this same gate;
    // neither may replace the explicit queued/running task selection.
    expect(shouldAutoSelectAgentTask("actor-a", "kg-1", true)).toBe(false)
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("requested-docx")
  })
})
