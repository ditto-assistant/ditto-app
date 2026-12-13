import { createMemo, createRoot, createSignal } from "solid-js"
import { describe, expect, it } from "vitest"
import type { MainSurface } from "@/hooks/useHomeScreen"
import {
  isChatSurfaceActive,
  shouldDeferHiddenChatWork,
} from "@/lib/chat/hiddenChatFeedGate"

const HIDDEN_SURFACES: MainSurface[] = [
  "agent-tasks",
  "files",
  "memories",
  "settings",
  "friends",
  "studio",
  "archived",
  "browser",
  "temporary",
]

describe("hidden ChatFeed work gate", () => {
  it("stays off by default when the rollout flag is disabled", () => {
    for (const surface of HIDDEN_SURFACES) {
      expect(shouldDeferHiddenChatWork(surface, false)).toBe(false)
    }
    expect(shouldDeferHiddenChatWork("chat", false)).toBe(false)
    expect(shouldDeferHiddenChatWork("new-chat", false)).toBe(false)
  })

  it("defers hidden chat work on every non-chat surface when enabled", () => {
    for (const surface of HIDDEN_SURFACES) {
      expect(isChatSurfaceActive(surface)).toBe(false)
      expect(shouldDeferHiddenChatWork(surface, true)).toBe(true)
    }
    expect(isChatSurfaceActive("chat")).toBe(true)
    expect(isChatSurfaceActive("new-chat")).toBe(true)
    expect(shouldDeferHiddenChatWork("chat", true)).toBe(false)
    expect(shouldDeferHiddenChatWork("new-chat", true)).toBe(false)
  })

  it("skips reactive message projection work while Code tab is active", () => {
    createRoot((dispose) => {
      const [surface, setSurface] = createSignal<MainSurface>("agent-tasks")
      const [messages, setMessages] = createSignal<string[]>(["m1", "m2"])
      let projectionRuns = 0

      const projected = createMemo(() => {
        if (shouldDeferHiddenChatWork(surface(), true)) return []
        projectionRuns += 1
        return messages().slice().reverse()
      })

      expect(projected()).toEqual([])
      expect(projectionRuns).toBe(0)

      // Streaming / background updates while hidden on Code must not run the
      // hidden chat projection.
      setMessages(["m1", "m2", "m3"])
      setMessages(["m1", "m2", "m3", "m4"])
      expect(projected()).toEqual([])
      expect(projectionRuns).toBe(0)

      // Returning to Chat resumes projection immediately.
      setSurface("chat")
      expect(projected()).toEqual(["m4", "m3", "m2", "m1"])
      expect(projectionRuns).toBe(1)

      dispose()
    })
  })
})
