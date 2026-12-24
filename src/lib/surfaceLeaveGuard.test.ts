import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  afterPendingSurfaceLeave,
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "./surfaceLeaveGuard"
import * as home from "@/hooks/useHomeScreen"

vi.mock("@/lib/chat/scrollController", () => ({
  rememberChatSurfaceDeparture: vi.fn(),
}))

let unregister = () => {}
afterEach(() => unregister())

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("surface leave guard", () => {
  it("commits ordinary navigation on the next flush without a guard", () => {
    home.requestFiles({ view: "projects", workspaceId: "workspace-a" })
    flush()
    expect(home.mainSurface()).toBe("files")
    expect(home.requestedFilesWorkspaceId()).toBe("workspace-a")
    home.requestSettings("workflows")
    flush()
    expect(home.mainSurface()).toBe("settings")
    expect(home.settingsSurfaceTab()).toBe("workflows")
  })

  it("defers the entire destination and uses only the latest request", async () => {
    home.requestSettings("workflows")
    flush()
    const before = home.requestedFilesWorkspaceId()
    const pending = deferred<boolean>()
    const save = vi.fn(() => pending.promise)
    unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: save,
    })
    home.requestFiles({ workspaceId: "first" })
    flush()
    home.requestFiles({ workspaceId: "latest", view: "projects" })
    flush()
    expect(home.mainSurface()).toBe("settings")
    expect(home.requestedFilesWorkspaceId()).toBe(before)
    expect(save).toHaveBeenCalledTimes(1)
    pending.resolve(true)
    await pending.promise
    flush()
    expect(home.mainSurface()).toBe("files")
    expect(home.requestedFilesWorkspaceId()).toBe("latest")
    expect(home.requestedFilesNavigation()?.view).toBe("projects")
  })

  it.each([false, true])(
    "does not resume a disposed guard's destination (allowed=%s)",
    async (allowed) => {
      const pending = deferred<boolean>()
      const action = vi.fn()
      unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending.promise,
      })
      runAfterSurfaceLeave(action)
      unregister()
      unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: async () => false,
      })
      pending.resolve(allowed)
      await pending.promise
      expect(action).not.toHaveBeenCalled()
    }
  )

  it("clears failed navigation so a later retry cannot replay it", async () => {
    const action = vi.fn()
    const retry = vi.fn()
    const save = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: save,
    })
    runAfterSurfaceLeave(action)
    await Promise.resolve()
    expect(action).not.toHaveBeenCalled()
    runAfterSurfaceLeave(retry)
    await Promise.resolve()
    expect(retry).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
  })
})

describe("same surface navigation", () => {
  it("does not change an open Files destination when Stay is selected", async () => {
    home.requestFiles({ workspaceId: "original", view: "list" })
    flush()
    unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: async () => false,
    })
    home.requestFiles({ workspaceId: "other", view: "projects" })
    flush()
    await Promise.resolve()
    expect(home.requestedFilesWorkspaceId()).toBe("original")
    expect(home.requestedFilesNavigation()?.view).toBe("list")
  })

  it("does not queue another thread in the same Chat surface when save fails", async () => {
    home.requestThread({ graphId: "main", sessionId: "original" })
    flush()
    unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: async () => {
        throw new Error("save failed")
      },
    })
    home.requestThread({ graphId: "other", sessionId: "other" })
    flush()
    await Promise.resolve()
    expect(home.requestedThread()).toEqual({
      graphId: "main",
      sessionId: "original",
    })
  })
})

describe("concurrent mounted editors", () => {
  it("asks both dirty editors and runs only the latest whole intent", async () => {
    const file = deferred<boolean>()
    const workflow = deferred<boolean>()
    const saveFile = vi.fn(() => file.promise)
    const saveWorkflow = vi.fn(() => workflow.promise)
    const removeFile = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: saveFile,
    })
    const removeWorkflow = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: saveWorkflow,
    })
    const first = vi.fn()
    const latest = vi.fn()
    try {
      runAfterSurfaceLeave(first)
      expect(saveWorkflow).toHaveBeenCalledOnce()
      expect(saveFile).not.toHaveBeenCalled()
      workflow.resolve(true)
      await workflow.promise
      expect(saveFile).toHaveBeenCalledOnce()
      runAfterSurfaceLeave(latest)
      expect(first).not.toHaveBeenCalled()
      file.resolve(true)
      await file.promise
      expect(first).not.toHaveBeenCalled()
      expect(latest).toHaveBeenCalledOnce()
    } finally {
      removeWorkflow()
      removeFile()
    }
  })

  it("a clean newly mounted editor cannot mask an older dirty file", async () => {
    const dirty = vi.fn(async () => false)
    const clean = vi.fn(async () => true)
    const removeDirty = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: dirty,
    })
    const removeClean = registerSurfaceLeaveGuard({
      shouldBlock: () => false,
      beforeLeave: clean,
    })
    const action = vi.fn()
    try {
      runAfterSurfaceLeave(action)
      await Promise.resolve()
      expect(dirty).toHaveBeenCalledOnce()
      expect(clean).not.toHaveBeenCalled()
      expect(action).not.toHaveBeenCalled()
    } finally {
      removeClean()
      removeDirty()
    }
  })

  it.each(["stay", "error", "throw"])(
    "cancels the whole leave when one editor answers %s",
    async (answer) => {
      const removeFile = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => {
          if (answer === "throw") throw new Error("save failed")
          return answer === "error"
            ? Promise.reject(new Error("save failed"))
            : Promise.resolve(false)
        },
      })
      const removeWorkflow = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: async () => true,
      })
      const action = vi.fn()
      try {
        runAfterSurfaceLeave(action)
        await Promise.resolve()
        await Promise.resolve()
        expect(action).not.toHaveBeenCalled()
      } finally {
        removeWorkflow()
        removeFile()
      }
    }
  )

  it("disposal drops the pending intent without unregistering a different editor", async () => {
    const pendingOld = deferred<boolean>()
    const action = vi.fn()
    const later = vi.fn()
    const existing = vi.fn(async () => false)
    const removeExisting = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: existing,
    })
    const removeOld = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pendingOld.promise,
    })
    try {
      runAfterSurfaceLeave(action)
      removeOld()
      pendingOld.resolve(true)
      await pendingOld.promise
      runAfterSurfaceLeave(later)
      await Promise.resolve()
      expect(existing).toHaveBeenCalledOnce()
      expect(action).not.toHaveBeenCalled()
      expect(later).not.toHaveBeenCalled()
    } finally {
      removeOld()
      removeExisting()
    }
  })

  it.each(["intent", "after"] as const)(
    "runs onCancel hooks when replay throws in %s",
    async (where) => {
      const pending = deferred<boolean>()
      const onCancel = vi.fn()
      unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending.promise,
      })
      runAfterSurfaceLeave(() => {
        if (where === "intent") throw new Error("intent failed")
      })
      expect(
        afterPendingSurfaceLeave(() => {
          if (where === "after") throw new Error("after failed")
        }, onCancel)
      ).toBe(true)
      pending.resolve(true)
      await pending.promise
      await Promise.resolve()
      expect(onCancel).toHaveBeenCalledTimes(1)
    }
  )
})
