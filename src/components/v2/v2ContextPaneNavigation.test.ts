import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { toggleV2ContextPane } from "./v2ContextPaneNavigation"

describe("header context toggle", () => {
  beforeEach(() => {
    setRightPaneTab("files")
    flush()
    setRightSidebarOpen(false)
    flush()
  })

  it("opens context without resetting the selected file", () => {
    const showList = vi.fn()
    toggleV2ContextPane(showList)
    flush()
    expect(rightSidebarOpen()).toBe(true)
    expect(showList).not.toHaveBeenCalled()
  })

  it.each(["agent-tasks", "contact"] as const)(
    "closes %s without clearing an inactive Files preview",
    (tab) => {
      setRightPaneTab(tab)
      flush()
      setRightSidebarOpen(true)
      flush()
      const showList = vi.fn()
      toggleV2ContextPane(showList)
      flush()
      expect(rightSidebarOpen()).toBe(false)
      expect(showList).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    "waits for unsaved editor approval before closing Files (allowed=%s)",
    async (allowed) => {
      setRightSidebarOpen(true)
      flush()
      const showList = vi.fn(() => setRightSidebarOpen(false))
      let resolve!: (allowed: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      try {
        toggleV2ContextPane(showList)
        flush()
        expect(rightSidebarOpen()).toBe(true)
        expect(showList).not.toHaveBeenCalled()
        resolve(allowed)
        await pending
        flush()
        expect(rightSidebarOpen()).toBe(!allowed)
        expect(showList).toHaveBeenCalledTimes(allowed ? 1 : 0)
      } finally {
        unregister()
      }
    }
  )
})
