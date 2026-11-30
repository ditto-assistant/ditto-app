import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopCapturedScreenFrame,
  DesktopFrontmostApp,
  DesktopToolOutcome,
} from "@/types/desktop"
import {
  createDesktopLiveSessionExtension,
  type DesktopLiveExtensionMessage,
  describeFrontmostApp,
} from "./desktopLiveRuntime"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe("desktopLiveRuntime", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("formats frontmost app transitions into context notes", () => {
    const ditto: DesktopFrontmostApp = {
      app: "Ditto Desktop",
      isDitto: true,
      title: "Chat",
    }
    const safari: DesktopFrontmostApp = {
      app: "Safari",
      bundleId: "com.apple.Safari",
      title: "Apple",
      isDitto: false,
    }
    expect(describeFrontmostApp(null, ditto)).toBe("User is in the Ditto app")
    expect(describeFrontmostApp(ditto, safari)).toBe(
      'User is now in Safari – "Apple"'
    )
    expect(describeFrontmostApp(safari, { ...safari })).toBeNull()
    expect(describeFrontmostApp(safari, ditto)).toBe(
      "User returned to the Ditto app"
    )
  })

  it("streams screen frames, skips backpressure, and pauses when muted and idle", async () => {
    vi.useFakeTimers()
    const sent: DesktopLiveExtensionMessage[] = []
    let buffered = 0
    let frameIndex = 0
    let frontmostApp: DesktopFrontmostApp = {
      app: "Ditto Desktop",
      isDitto: true,
    }

    const ext = createDesktopLiveSessionExtension({
      bridge: {
        captureScreen: async () => ({
          ok: true as const,
          value: {
            data: `frame-${++frameIndex}`,
            mimeType: "image/jpeg",
            width: 1280,
            height: 720,
            display: { x: 0, y: 0, width: 1280, height: 720, scaleFactor: 2 },
          } satisfies DesktopCapturedScreenFrame,
        }),
        frontmost: async () => ({ ok: true as const, value: frontmostApp }),
        runComputerTool: async () => ({
          ok: true as const,
          value: { ok: true },
        }),
      },
      send: (message) => sent.push(message),
      isOpen: () => true,
      bufferedAmount: () => buffered,
    })

    ext.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.some((m) => m.type === "image" && m.data === "frame-1")).toBe(
      true
    )
    expect(sent.some((m) => m.type === "context")).toBe(true)

    // High socket backlog drops the frame without queuing unboundedly.
    const imagesBefore = sent.filter((m) => m.type === "image").length
    buffered = 1024 * 1024
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent.filter((m) => m.type === "image").length).toBe(imagesBefore)
    buffered = 0

    // Frontmost app change sends a context note.
    frontmostApp = { app: "Safari", title: "Docs", isDitto: false }
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent.findLast((m) => m.type === "context")?.text).toBe(
      'User is now in Safari – "Docs"'
    )

    // Muted + idle pauses after 30s, then resumes immediately on activity.
    ext.setMuted(true)
    await vi.advanceTimersByTimeAsync(31_000)
    const countAtPause = sent.filter((m) => m.type === "image").length
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent.filter((m) => m.type === "image").length).toBe(countAtPause)

    ext.noteActivity()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.filter((m) => m.type === "image").length).toBe(countAtPause + 1)

    ext.stop()
  })

  it("serializes desktop tool calls, sends a post-action frame before answering, and handles cancel/interrupt", async () => {
    vi.useFakeTimers()
    const sent: DesktopLiveExtensionMessage[] = []
    const actingHistory: boolean[] = []
    const gates: Record<
      string,
      ReturnType<typeof deferred<{ ok: true; value: DesktopToolOutcome }>>
    > = {}
    const executed: string[] = []

    const ext = createDesktopLiveSessionExtension({
      bridge: {
        captureScreen: async () => ({
          ok: true as const,
          value: {
            data: "post-action-frame",
            mimeType: "image/jpeg",
            width: 1280,
            height: 720,
            display: { x: 0, y: 0, width: 1280, height: 720, scaleFactor: 2 },
          },
        }),
        frontmost: async () => ({
          ok: true as const,
          value: { app: "Ditto Desktop", isDitto: true },
        }),
        runComputerTool: (name) => {
          executed.push(name)
          gates[name] = deferred()
          return gates[name].promise
        },
      },
      send: (message) => sent.push(message),
      isOpen: () => true,
      bufferedAmount: () => 0,
      onActingChange: (acting) => actingHistory.push(acting),
    })

    ext.start()
    await vi.advanceTimersByTimeAsync(0)
    sent.length = 0

    ext.handleToolCall({ id: "t1", name: "computer_click", args: { x: 10 } })
    ext.handleToolCall({ id: "t2", name: "computer_type_text", args: {} })
    ext.handleToolCall({ id: "t3", name: "computer_scroll", args: {} })
    await vi.advanceTimersByTimeAsync(0)

    expect(executed).toEqual(["computer_click"])
    expect(ext.isActing()).toBe(true)

    // Cancel t2 silently; interrupt t3 with an error result.
    ext.cancelTools(["t2"])
    ext.cancelQueued("User interrupted")

    gates.computer_click.resolve({
      ok: true,
      value: { ok: true, result: { clicked: true } },
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(executed).toEqual(["computer_click"])
    expect(ext.isActing()).toBe(false)
    expect(actingHistory).toEqual([true, false])
    const results = sent.filter((m) => m.type === "client_tool_result")
    expect(results).toEqual([
      {
        type: "client_tool_result",
        id: "t3",
        ok: false,
        error: "User interrupted",
      },
      {
        type: "client_tool_result",
        id: "t1",
        ok: true,
        result: { clicked: true },
      },
    ])
    // Post-action frame went out before t1's result.
    const t1Index = sent.findIndex(
      (m) => m.type === "client_tool_result" && m.id === "t1"
    )
    expect(sent[t1Index - 1]?.type).toBe("image")

    ext.stop()
  })
})
