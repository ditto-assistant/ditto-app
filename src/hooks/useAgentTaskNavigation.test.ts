/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEffect, createRoot, flush } from "solid-js"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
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
  dismissAgentTaskSelection,
  rememberSelectedAgentTask,
  requestAgentTask,
  selectedAgentTaskForScope,
  shouldAutoSelectAgentTask,
} from "./useAgentTaskNavigation"

describe("exact task navigation scope", () => {
  it("never restores a dismissed task while reactive observers handle Back", () => {
    rememberSelectedAgentTask("back-observer", "kg-back", "completed-job")
    let observed: string | undefined
    const dispose = createRoot((dispose) => {
      createEffect(
        () => selectedAgentTaskForScope("back-observer", "kg-back"),
        (value) => {
          observed = value
        }
      )
      return dispose
    })
    flush()
    expect(observed).toBe("completed-job")
    dismissAgentTaskSelection("back-observer", "kg-back", {
      jobId: "completed-job",
    })
    flush()
    expect(observed).toBeUndefined()
    dispose()
  })

  beforeEach(() => {
    sessionStorage.clear()
    requestMainAgent()
    setRightPaneTab("files")
    setRightSidebarOpen(false)
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it("opens an exact desktop task in the canonical Tasks surface", () => {
    requestAgentTask({ jobId: "job-shared", userId: "actor-a", kgID: "kg-1" })

    flush()
    expect(mainSurface()).toBe("agent-tasks")
    flush()
    expect(rightSidebarOpen()).toBe(false)
    flush()
    expect(rightPaneTab()).toBe("files")
    flush()
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-shared")
    flush()
    expect(selectedAgentTaskForScope("actor-a", "")).toBeUndefined()
    flush()
    expect(selectedAgentTaskForScope("actor-b", "kg-1")).toBeUndefined()
  })

  it("keeps the full Tasks surface on a narrow viewport", () => {
    requestNewChat()
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: false,
    } as MediaQueryList)

    requestAgentTask({ jobId: "job-mobile", userId: "actor-a", kgID: "kg-1" })

    flush()
    expect(mainSurface()).toBe("agent-tasks")
    flush()
    expect(rightSidebarOpen()).toBe(false)
    flush()
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-mobile")
  })

  it("keeps the canonical direct Tasks destination as a full surface", () => {
    requestAgentTasks()

    flush()
    expect(mainSurface()).toBe("agent-tasks")
    flush()
    expect(rightSidebarOpen()).toBe(false)
  })

  it("keeps the current selection and pane when a dirty editor cancels task navigation", async () => {
    rememberSelectedAgentTask("guard-actor", "kg-1", "current-job")
    setRightSidebarOpen(true)
    let resolve!: (allowed: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      requestAgentTask({
        jobId: "next-job",
        userId: "guard-actor",
        kgID: "kg-1",
      })
      flush()
      expect(selectedAgentTaskForScope("guard-actor", "kg-1")).toBe(
        "current-job"
      )
      flush()
      expect(mainSurface()).toBe("chat")
      flush()
      expect(rightSidebarOpen()).toBe(true)
      resolve(false)
      await pending
      flush()
      expect(selectedAgentTaskForScope("guard-actor", "kg-1")).toBe(
        "current-job"
      )
      flush()
      expect(mainSurface()).toBe("chat")
      flush()
      expect(rightSidebarOpen()).toBe(true)
    } finally {
      unregister()
    }
  })

  it("keeps independent selections across graph and account switches", () => {
    rememberSelectedAgentTask("actor-a", "kg-1", "job-a-shared")
    rememberSelectedAgentTask("actor-a", "", "job-a-main")
    rememberSelectedAgentTask("actor-b", "kg-1", "job-b-shared")

    flush()
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("job-a-shared")
    flush()
    expect(selectedAgentTaskForScope("actor-a", "")).toBe("job-a-main")
    flush()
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
    flush()
    expect(shouldAutoSelectAgentTask("actor-a", "kg-1", true)).toBe(false)
    flush()
    expect(selectedAgentTaskForScope("actor-a", "kg-1")).toBe("requested-docx")
  })

  it("keeps dismissals specific to task kind, account, and graph", () => {
    dismissAgentTaskSelection("dismissed-actor", "kg-1", { jobId: "shared-id" })

    flush()
    expect(
      shouldAutoSelectAgentTask("dismissed-actor", "kg-1", true, {
        jobId: "shared-id",
      })
    ).toBe(false)
    flush()
    expect(
      shouldAutoSelectAgentTask("other-actor", "kg-1", true, {
        jobId: "shared-id",
      })
    ).toBe(true)
    flush()
    expect(
      shouldAutoSelectAgentTask("dismissed-actor", "kg-2", true, {
        jobId: "shared-id",
      })
    ).toBe(true)
    flush()
    expect(
      shouldAutoSelectAgentTask("dismissed-actor", "kg-1", true, {
        workflowId: "shared-id",
      })
    ).toBe(true)
    flush()
    expect(
      shouldAutoSelectAgentTask("dismissed-actor", "kg-1", true, {
        jobId: "new-job",
      })
    ).toBe(true)
  })

  it("treats only the matching account and graph's workflow request as explicit", () => {
    requestAgentTask({
      jobId: "",
      workflowId: "requested-workflow",
      userId: "workflow-actor",
      kgID: "kg-workflow",
    })
    flush()
    expect(
      shouldAutoSelectAgentTask("workflow-actor", "kg-workflow", true)
    ).toBe(false)
    flush()
    expect(
      shouldAutoSelectAgentTask("different-actor", "kg-workflow", true)
    ).toBe(true)
    flush()
    expect(
      shouldAutoSelectAgentTask("workflow-actor", "different-kg", true)
    ).toBe(true)
    dismissAgentTaskSelection("workflow-actor", "kg-workflow", {
      workflowId: "requested-workflow",
    })
    flush()
    expect(
      shouldAutoSelectAgentTask("workflow-actor", "kg-workflow", true)
    ).toBe(true)
  })
})
