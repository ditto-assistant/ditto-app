import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopCapturedScreenFrame,
  DesktopFrontmostApp,
  DesktopToolOutcome,
} from "@/types/desktop"
import {
  createDesktopLiveSessionExtension,
  describeFrontmostApp,
  type DesktopLiveExtensionMessage,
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

  it("says once that it can't see the screen, and again when it can", async () => {
    vi.useFakeTimers()
    const sent: DesktopLiveExtensionMessage[] = []
    const onScreenUnavailable = vi.fn()
    let refused = true
    const ext = createDesktopLiveSessionExtension({
      bridge: {
        captureScreen: async () =>
          refused
            ? { ok: false as const, code: "failed" }
            : {
                ok: true as const,
                value: {
                  data: "frame",
                  mimeType: "image/jpeg",
                  width: 1,
                  height: 1,
                  display: { x: 0, y: 0, width: 1, height: 1, scaleFactor: 1 },
                } satisfies DesktopCapturedScreenFrame,
              },
        frontmost: async () => ({ ok: false as const, code: "failed" }),
        runComputerTool: async () => ({
          ok: true as const,
          value: { ok: true },
        }),
      },
      send: (message) => sent.push(message),
      isOpen: () => true,
      bufferedAmount: () => 0,
      onScreenUnavailable,
    })
    const notes = () =>
      sent.flatMap((m) => (m.type === "context" ? [m.text] : []))
    ext.start()
    await vi.advanceTimersByTimeAsync(2000)
    expect(notes()).toEqual([])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(notes()).toEqual([expect.stringContaining("cannot see")])
    expect(onScreenUnavailable).toHaveBeenCalledTimes(1)
    refused = false
    await vi.advanceTimersByTimeAsync(4000)
    expect(notes().at(-1)).toContain("again")
    ext.stop()
  })

  it("streams screen frames, skips backpressure, and pauses when muted and idle", async () => {
    vi.useFakeTimers()
    const sent: DesktopLiveExtensionMessage[] = []
    let buffered = 0
    let requestedWidth: number | undefined
    let frameIndex = 0
    let frontmostApp: DesktopFrontmostApp = {
      app: "Ditto Desktop",
      isDitto: true,
    }

    const ext = createDesktopLiveSessionExtension({
      bridge: {
        captureScreen: async (options) => {
          requestedWidth = options?.maxWidth
          return {
            ok: true as const,
            value: {
              data: `frame-${++frameIndex}`,
              mimeType: "image/jpeg",
              width: 1280,
              height: 720,
              display: { x: 0, y: 0, width: 1280, height: 720, scaleFactor: 2 },
            } satisfies DesktopCapturedScreenFrame,
          }
        },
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
    expect(requestedWidth).toBe(768)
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
    await vi.advanceTimersByTimeAsync(1799)
    expect(sent.some((m) => m.type === "image")).toBe(false)
    await vi.advanceTimersByTimeAsync(201)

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

  it("does not report timeout failure or run queued tools concurrently while an in-flight tool has not settled", async () => {
    vi.useFakeTimers()
    const sent: DesktopLiveExtensionMessage[] = []
    const executed: string[] = []
    const first = deferred<{ ok: true; value: DesktopToolOutcome }>()
    const second = deferred<{ ok: true; value: DesktopToolOutcome }>()

    const ext = createDesktopLiveSessionExtension({
      bridge: {
        captureScreen: async () => ({
          ok: true as const,
          value: {
            data: "frame",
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
          return executed.length === 1 ? first.promise : second.promise
        },
      },
      send: (message) => sent.push(message),
      isOpen: () => true,
      bufferedAmount: () => 0,
      toolTimeoutMs: 5_000,
    })

    ext.start()
    await vi.advanceTimersByTimeAsync(0)
    sent.length = 0

    ext.handleToolCall({ id: "t1", name: "computer_click", args: { x: 10 } })
    ext.handleToolCall({ id: "t2", name: "computer_type_text", args: {} })
    await vi.advanceTimersByTimeAsync(0)
    expect(executed).toEqual(["computer_click"])

    // Past the timeout deadline while t1 is still in flight: neither a timeout
    // result nor the queued t2 may run concurrently with t1.
    await vi.advanceTimersByTimeAsync(6_000)
    expect(executed).toEqual(["computer_click"])
    expect(sent.filter((m) => m.type === "client_tool_result")).toEqual([])

    // Once t1 actually stops, its known success is preserved (preventing a
    // duplicate retry of an already-completed side effect), and only then does
    // t2 start.
    first.resolve({ ok: true, value: { ok: true, result: { clicked: true } } })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.filter((m) => m.type === "client_tool_result")).toEqual([
      {
        type: "client_tool_result",
        id: "t1",
        ok: true,
        result: { clicked: true },
      },
    ])
    expect(executed).toEqual(["computer_click", "computer_type_text"])

    // A tool that exceeds the deadline and settles with a failure reports timeout.
    await vi.advanceTimersByTimeAsync(6_000)
    second.resolve({
      ok: true,
      value: { ok: false, error: "host error" },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(
      sent.find((m) => m.type === "client_tool_result" && m.id === "t2")
    ).toEqual({
      type: "client_tool_result",
      id: "t2",
      ok: false,
      error: "computer_type_text timed out after 5000 ms",
    })

    ext.stop()
  })
})
