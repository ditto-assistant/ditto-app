import { createMemo, createRoot, createSignal, flush } from "solid-js"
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
    const [surface, setSurface] = createSignal<MainSurface>("agent-tasks")
    const [messages, setMessages] = createSignal<string[]>(["m1", "m2"])
    let projectionRuns = 0

    let disposeRoot: (() => void) | undefined
    const projected = createRoot((dispose) => {
      disposeRoot = dispose
      return createMemo(() => {
        if (shouldDeferHiddenChatWork(surface(), true)) return []
        projectionRuns += 1
        return messages().slice().reverse()
      })
    })

    try {
      expect(projected()).toEqual([])
      expect(projectionRuns).toBe(0)

      // Streaming / background updates while hidden on Code must not run the
      // hidden chat projection.
      setMessages(["m1", "m2", "m3"])
      flush()
      setMessages(["m1", "m2", "m3", "m4"])
      flush()
      expect(projected()).toEqual([])
      expect(projectionRuns).toBe(0)

      // Returning to Chat resumes projection immediately.
      setSurface("chat")
      flush()
      expect(projected()).toEqual(["m4", "m3", "m2", "m1"])
      expect(projectionRuns).toBe(1)
    } finally {
      disposeRoot?.()
    }
  })

  it("eliminates hidden-view recomputations across 200 streaming updates on Code tab", () => {
    const runTrial = (deferEnabled: boolean) => {
      const [surface] = createSignal<MainSurface>("agent-tasks")
      const initial = Array.from({ length: 100 }, (_, i) => `msg-${i}`)
      const [messages, setMessages] = createSignal<string[]>(initial)
      let projectionRuns = 0
      let attentionScans = 0

      let disposeRoot: (() => void) | undefined
      const projected = createRoot((dispose) => {
        disposeRoot = dispose
        const display = createMemo(() => {
          if (shouldDeferHiddenChatWork(surface(), deferEnabled)) return []
          projectionRuns += 1
          return messages().slice().reverse()
        })
        const attention = createMemo(() => {
          if (shouldDeferHiddenChatWork(surface(), deferEnabled)) return 0
          attentionScans += 1
          return display().reduce((acc, m) => acc + m.length, 0)
        })
        return { display, attention }
      })

      const t0 = performance.now()
      try {
        projected.attention()
        for (let i = 0; i < 200; i += 1) {
          setMessages([...initial, `stream-token-${i}`])
          flush()
          projected.attention()
        }
        return {
          projectionRuns,
          attentionScans,
          elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
        }
      } finally {
        disposeRoot?.()
      }
    }

    const baseline = runTrial(false)
    const deferred = runTrial(true)

    expect(baseline.projectionRuns).toBe(201)
    expect(baseline.attentionScans).toBe(201)
    expect(deferred.projectionRuns).toBe(0)
    expect(deferred.attentionScans).toBe(0)
  })
})
