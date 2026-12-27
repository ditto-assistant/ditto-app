import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { resolvePixelLookForThread, threadOfAgent } from "./livePixelLook"

const agent = (id: string, mainThreadId: string, color: string) =>
  ({
    id,
    kind: "agent",
    name: id,
    kgId: "",
    mainThreadId,
    metadata: { avatar: { pixel: { color, shape: "cat" } } },
  }) as unknown as ChatAgent

describe("threadOfAgent", () => {
  const agents = [agent("ops", "thread-9", "rose"), agent("plan", "", "rose")]

  it("finds an agent whose own chat has another id", () => {
    expect(threadOfAgent("ops", agents)).toBe("thread-9")
    expect(threadOfAgent("plan", agents)).toBe("plan")
    expect(threadOfAgent("main", agents)).toBe("main")
    expect(threadOfAgent("gone", agents)).toBeUndefined()
  })

  it("gives a replying agent its own look instead of Ditto's", () => {
    const look = (thread?: string) =>
      resolvePixelLookForThread(thread, [], agents, undefined)
    expect(look(threadOfAgent("ops", agents))).not.toEqual(look("main"))
    // The agent's id alone is not a thread, which used to show Ditto.
    expect(look("ops")).toEqual(look("main"))
  })
})
