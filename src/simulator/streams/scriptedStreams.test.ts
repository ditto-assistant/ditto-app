import { afterEach, describe, expect, it, vi } from "vitest"
import type { PromptOptions } from "./simulatePrompt"
import {
  runScriptedStream,
  scriptedStreamFor,
  STREAM_SCRIPTS,
} from "./scriptedStreams"

const record = vi.fn((_session, _input, text: string) => ({
  id: "pair-1",
  output: [] as unknown[],
  text,
})) as never

describe("scripted simulator streams", () => {
  afterEach(() => {
    vi.useRealTimers()
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/")
  })

  it("selects a script from the prompt or a remembered ?stream=", () => {
    expect(scriptedStreamFor("hello")).toBeNull()
    expect(scriptedStreamFor("sim:firehose please")?.name).toBe("firehose")
    window.history.replaceState(null, "", "/?stream=bursty")
    expect(scriptedStreamFor("hello")?.name).toBe("bursty")
    window.history.replaceState(null, "", "/")
    expect(scriptedStreamFor("hello")?.name).toBe("bursty")
    window.history.replaceState(null, "", "/?stream=")
    expect(scriptedStreamFor("hello")).toBeNull()
  })

  it("has unique names", () => {
    const names = STREAM_SCRIPTS.map((script) => script.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it("streams every delta and reports usage before the pair id", async () => {
    vi.useFakeTimers()
    const events: string[] = []
    let text = ""
    const opts = {
      input: [],
      textCallback: (delta: string) => {
        text += delta
      },
      onModelRouting: () => events.push("routing"),
      onUsage: () => events.push("usage"),
      onPairID: () => events.push("pair"),
    } as unknown as PromptOptions
    const script = STREAM_SCRIPTS.find((s) => s.name === "markdown")!
    const done = runScriptedStream(opts, script, record)
    await vi.runAllTimersAsync()
    const result = await done
    expect(result).toBe(text)
    expect(text).toContain("## What to do this week")
    expect(events).toEqual(["routing", "usage", "pair"])
  })

  it("fails mid-stream after partial text", async () => {
    vi.useFakeTimers()
    let text = ""
    const opts = {
      input: [],
      textCallback: (delta: string) => {
        text += delta
      },
    } as unknown as PromptOptions
    const script = STREAM_SCRIPTS.find((s) => s.name === "error-mid")!
    const done = runScriptedStream(opts, script, record)
    const failed = expect(done).rejects.toMatchObject({ status: 502 })
    await vi.runAllTimersAsync()
    await failed
    expect(text.length).toBeGreaterThan(100)
  })
})
