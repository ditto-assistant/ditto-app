import { describe, expect, it, vi } from "vitest"
import {
  createSimulatorSession,
  deleteSimulatorSession,
  onSimulatorSessionDeleted,
} from "@/simulator/mockChatState"
import { writeSimulatorRecipe } from "@/simulator/mockRecipes"
import { SIMULATOR_USER_ID } from "@/simulator/simulatorConfig"
import type { ContentV2 } from "@/types/memory"
import { guideTurn, runGuideTurn } from "./guideInChat"
import type { PromptOptions } from "./simulatePrompt"
import { streamChunks } from "./streamChunks"

const GUIDE = "Test packing guide"
writeSimulatorRecipe(SIMULATOR_USER_ID, "sim-test-guide", {
  name: GUIDE,
  description: "",
  status: "active",
  runsInChat: true,
  steps: [
    {
      name: "Follow the guide",
      kind: "agentic",
      goal: 'Ask: "Where are you going?" Then ask: "How many nights?" Then ask: "What is packed?"',
    },
  ],
})
const start = `Start my guide "${GUIDE}".`

describe("streamChunks", () => {
  it("never drops text, even a long unbroken run", () => {
    const text =
      "See https://example.com/a-very-long-unbroken-path-with-no-spaces-at-all for details."
    const chunks = streamChunks(text)
    expect(chunks.join("")).toBe(text)
    expect(
      Math.max(...chunks.map((chunk) => chunk.length))
    ).toBeLessThanOrEqual(25)
  })

  it("breaks at spaces where it can", () => {
    expect(streamChunks("one two three")).toEqual(["one two three"])
    expect(streamChunks("").join("")).toBe("")
  })
})

describe("guide in chat", () => {
  it("keeps the Guide started card with the recorded turn", async () => {
    vi.useFakeTimers()
    const session = createSimulatorSession({ title: "guide" })
    const turn = guideTurn(session.id, start)
    expect(turn?.toolResult).toBeDefined()
    const memory: { id: string; output?: ContentV2[] } = { id: "pair-1" }
    const streamed: string[] = []
    const done = runGuideTurn(
      {
        input: start,
        sessionId: session.id,
        textCallback: (chunk: string) => streamed.push(chunk),
      } as unknown as PromptOptions,
      turn!,
      () => memory
    )
    await vi.runAllTimersAsync()
    const text = await done
    vi.useRealTimers()

    expect(streamed.join("")).toBe(text)
    const [call, result, last] = memory.output ?? []
    expect(call?.type).toBe("tool_call")
    expect(call?.toolCall?.name).toBe("run_workflow")
    expect(result?.toolCallResponse?.id).toBe(call?.toolCall?.id)
    expect(result?.toolCallResponse?.output).toBe(turn!.toolResult!.output)
    expect(last).toEqual({ type: "text", content: text })
    deleteSimulatorSession(session.id)
  })

  it("forgets the questions left when the chat is deleted", () => {
    const kept = createSimulatorSession({ title: "kept" })
    guideTurn(kept.id, start)
    expect(guideTurn(kept.id, "Lisbon")?.text).toBe("Got it. How many nights?")

    const dropped = createSimulatorSession({ title: "dropped" })
    guideTurn(dropped.id, start)
    expect(deleteSimulatorSession(dropped.id)).toBe(true)
    expect(guideTurn(dropped.id, "Lisbon")).toBeNull()

    deleteSimulatorSession(kept.id)
  })
})

describe("onSimulatorSessionDeleted", () => {
  it("stops calling a listener once it is removed", () => {
    const seen: string[] = []
    const stop = onSimulatorSessionDeleted((id) => seen.push(id))
    const first = createSimulatorSession({ title: "first" })
    deleteSimulatorSession(first.id)
    stop()
    const second = createSimulatorSession({ title: "second" })
    deleteSimulatorSession(second.id)
    expect(seen).toEqual([first.id])
  })
})
