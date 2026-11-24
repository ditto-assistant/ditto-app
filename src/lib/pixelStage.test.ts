import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { activeBotFor } from "@/components/shell/activeBot"
import {
  agentHasKnownMessages,
  beginPixelStageSwitch,
  clearPendingPixelStage,
  latestSidebarBurrow,
  pendingPixelStage,
  resetPixelStage,
} from "./pixelStage"

const makeAgent = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 0,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...extra,
})

describe("pixelStage client-side switch coordination", () => {
  beforeEach(() => {
    resetPixelStage()
    flush()
  })

  it("publishes the pending target and burrow timestamp synchronously and ignores stale clears", () => {
    const ops = makeAgent("ops", {
      name: "Ops",
      lastMessage: {
        at: new Date("2026-11-24T12:00:00Z"),
        threadId: "ops-main",
        text: "All green",
        senderName: "Ops",
        fromSelf: false,
      },
    })
    const research = makeAgent("research", { name: "Research", threadCount: 0 })

    const token1 = beginPixelStageSwitch(ops)
    flush()
    expect(pendingPixelStage()?.agentKey).toBe("ops")
    expect(pendingPixelStage()?.hasKnownMessages).toBe(true)
    expect(latestSidebarBurrow()?.agentId).toBe("ops")

    const token2 = beginPixelStageSwitch(research)
    flush()
    expect(pendingPixelStage()?.agentKey).toBe("research")
    expect(pendingPixelStage()?.hasKnownMessages).toBe(false)
    expect(latestSidebarBurrow()?.agentId).toBe("research")

    // Clearing the superseded first token must not wipe the newer click's preview.
    clearPendingPixelStage(token1)
    flush()
    expect(pendingPixelStage()?.agentKey).toBe("research")

    clearPendingPixelStage(token2)
    flush()
    expect(pendingPixelStage()).toBeNull()
  })

  it("detects known messages from agent metadata before history loads", () => {
    expect(agentHasKnownMessages(undefined)).toBe(false)
    expect(agentHasKnownMessages(makeAgent("empty"))).toBe(false)
    expect(
      agentHasKnownMessages(makeAgent("with-threads", { threadCount: 2 }))
    ).toBe(true)
    expect(
      agentHasKnownMessages(
        makeAgent("with-preview", {
          lastMessage: {
            at: new Date("2026-11-24T12:00:00Z"),
            threadId: "t1",
            text: "Hello",
            senderName: "Bot",
            fromSelf: false,
          },
        })
      )
    ).toBe(true)
  })

  it("resolves agents whose mainThreadId is empty using their agent id", () => {
    const custom = makeAgent("agent-no-main", {
      name: "Custom",
      mainThreadId: "",
    })
    expect(activeBotFor("agent-no-main", [], [custom])?.id).toBe(
      "agent-no-main"
    )
  })
})
