import { describe, expect, it, vi } from "vitest"
import type { addSimulatorConversation } from "../mockChatState"
import {
  GOOGLE_WORKSPACE_DEMO_REPLY,
  googleWorkspaceDemoTurnFor,
  runGoogleWorkspaceDemoTurn,
} from "./googleWorkspaceDemo"
import type { PromptOptions } from "./simulatePrompt"

const QUESTION =
  "What's on my calendar this week, and is there anything in my inbox I should prepare for it?"

describe("googleWorkspaceDemoTurnFor", () => {
  it("matches the demo question only", () => {
    expect(googleWorkspaceDemoTurnFor(QUESTION)).toBe(true)
    expect(googleWorkspaceDemoTurnFor("what's on my calendar this week?")).toBe(
      false
    )
    expect(googleWorkspaceDemoTurnFor("Summarize my inbox")).toBe(false)
  })
})

describe("runGoogleWorkspaceDemoTurn", () => {
  it("reads the calendar and the inbox, then records the reply", async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    let streamed = ""
    const memory = { id: "pair-1", output: [] as unknown[] }
    const record = vi.fn(
      () => memory
    ) as unknown as typeof addSimulatorConversation
    const opts = {
      input: [{ type: "text", content: QUESTION }],
      sessionId: "main",
      onToolCallProgress: ({ name }: { name: string }) => calls.push(name),
      textCallback: (chunk: string) => {
        streamed += chunk
      },
      onPairID: vi.fn(),
    } as unknown as PromptOptions
    const done = runGoogleWorkspaceDemoTurn(opts, record)
    await vi.runAllTimersAsync()
    const text = await done
    vi.useRealTimers()

    expect(calls).toEqual(["GOOGLECALENDAR_EVENTS_LIST", "GMAIL_FETCH_EMAILS"])
    expect(text).toBe(GOOGLE_WORKSPACE_DEMO_REPLY)
    expect(streamed).toBe(GOOGLE_WORKSPACE_DEMO_REPLY)
    expect(record).toHaveBeenCalledOnce()
    expect(memory.output.at(-1)).toEqual({
      type: "text",
      content: GOOGLE_WORKSPACE_DEMO_REPLY,
    })
    expect(opts.onPairID).toHaveBeenCalledWith("pair-1")
  })
})
