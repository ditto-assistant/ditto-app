import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { activeBotFor } from "@/components/shell/activeBot"
import {
  agentHasKnownMessages,
  announceSidebarBurrowIfSwitching,
  beginPixelStageSwitch,
  claimPixelStage,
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

  it("keeps pending tokens monotonic across resets and skips burrow announcements for an already-staged agent", () => {
    const ops = makeAgent("ops", { name: "Ops" })
    const research = makeAgent("research", { name: "Research" })

    const beforeResetToken = beginPixelStageSwitch(ops)
    flush()
    resetPixelStage()
    flush()

    const afterResetToken = beginPixelStageSwitch(research)
    flush()
    expect(afterResetToken).not.toBe(beforeResetToken)
    clearPendingPixelStage(beforeResetToken)
    flush()
    expect(pendingPixelStage()?.agentKey).toBe("research")
    clearPendingPixelStage(afterResetToken)
    flush()

    resetPixelStage()
    claimPixelStage("ops")
    flush()
    announceSidebarBurrowIfSwitching("ops")
    expect(latestSidebarBurrow()).toBeNull()

    // Even while another agent is pending, announcing for the already-staged
    // agent must still be suppressed.
    const token = beginPixelStageSwitch(research)
    flush()
    expect(latestSidebarBurrow()?.agentId).toBe("research")
    announceSidebarBurrowIfSwitching("ops")
    expect(latestSidebarBurrow()?.agentId).toBe("research")
    clearPendingPixelStage(token)
    flush()

    resetPixelStage()
    claimPixelStage("ops")
    flush()
    announceSidebarBurrowIfSwitching("research")
    expect(latestSidebarBurrow()?.agentId).toBe("research")
  })

  it("detects known messages from agent metadata before history loads", () => {
    expect(agentHasKnownMessages(undefined)).toBe(false)
    expect(agentHasKnownMessages(makeAgent("empty"))).toBe(false)
    expect(
      agentHasKnownMessages(makeAgent("lone-empty-main", { threadCount: 1 }))
    ).toBe(false)
    expect(
      agentHasKnownMessages(makeAgent("with-threads", { threadCount: 2 }))
    ).toBe(true)
    expect(
      agentHasKnownMessages(
        makeAgent("with-preview", {
          lastMessage: {
            at: new Date("2026-11-24T12:00:00Z"),
            threadId: "with-preview-main",
            text: "Hello",
            senderName: "Bot",
            fromSelf: false,
          },
        })
      )
    ).toBe(true)
    expect(
      agentHasKnownMessages(
        makeAgent("secondary-only", {
          threadCount: 2,
          lastMessage: {
            at: new Date("2026-11-24T12:00:00Z"),
            threadId: "secondary-thread-99",
            text: "Other thread",
            senderName: "Bot",
            fromSelf: false,
          },
        })
      )
    ).toBe(false)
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
