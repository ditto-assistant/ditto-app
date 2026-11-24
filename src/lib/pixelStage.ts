import { createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"

export interface PendingPixelStage {
  readonly token: number
  readonly agentKey: string
  readonly threadId: string
  readonly bot: ChatAgent | undefined
  readonly hasKnownMessages: boolean
}

/**
 * Coordinates the two-phase "zup → zoot" handoff between an agent's sidebar
 * Pixel avatar (Phase 1: burrows down into its slot) and the bottom-right
 * PixelCompanion above the composer (Phase 2: pops up on stage).
 */
const [stagedPixelAgentId, setStagedPixelAgentId] = createSignal<string | null>(
  null
)
const [pendingPixelStage, setPendingPixelStage] =
  createSignal<PendingPixelStage | null>(null)

// Read imperatively during stage handoffs (no reactive subscription needed).
let lastBurrow: { agentId: string; at: number } | null = null
let nextPendingToken = 0

export { pendingPixelStage, stagedPixelAgentId }

export function pixelStageKeyFor(agent: { id: string; kind?: string }): string {
  return agent.kind === "main" ? "main" : agent.id
}

export function agentHasKnownMessages(bot: ChatAgent | undefined): boolean {
  if (!bot) return false
  const mainThreadId = bot.kind === "main" ? "main" : bot.mainThreadId || bot.id
  if (bot.lastMessage?.text?.trim()) {
    return (
      !bot.lastMessage.threadId ||
      bot.lastMessage.threadId === mainThreadId ||
      bot.kind === "main"
    )
  }
  return (bot.threadCount ?? 0) > 0
}

export function claimPixelStage(agentId: string | null): void {
  setStagedPixelAgentId(agentId)
}

export function releasePixelStage(agentId: string): void {
  if (stagedPixelAgentId() === agentId) {
    setStagedPixelAgentId(null)
  }
}

export function announceSidebarBurrow(agentId: string): void {
  lastBurrow = {
    agentId,
    at: typeof performance !== "undefined" ? performance.now() : Date.now(),
  }
}

/**
 * Announces a sidebar burrow only when switching to a different agent than the
 * one currently staged or pending, so navigating between threads of the same
 * agent does not re-burrow an already-staged companion.
 */
export function announceSidebarBurrowIfSwitching(agentId: string): void {
  const current = pendingPixelStage()?.agentKey ?? stagedPixelAgentId()
  if (current === agentId) return
  announceSidebarBurrow(agentId)
}

/**
 * Starts a client-side sidebar → bottom-right stage switch on the click frame
 * itself, before any deferred navigation or conversation fetch runs. Returns a
 * token that the caller clears once the real navigation commits or cancels.
 */
export function beginPixelStageSwitch(bot: ChatAgent | undefined): number {
  const agentKey = bot ? pixelStageKeyFor(bot) : "main"
  const threadId =
    !bot || bot.kind === "main" ? "main" : bot.mainThreadId || bot.id
  announceSidebarBurrowIfSwitching(agentKey)
  const token = ++nextPendingToken
  setPendingPixelStage({
    token,
    agentKey,
    threadId,
    bot,
    hasKnownMessages: agentHasKnownMessages(bot),
  })
  return token
}

export function clearPendingPixelStage(token?: number): void {
  const current = pendingPixelStage()
  if (!current) return
  if (token !== undefined && current.token !== token) return
  setPendingPixelStage(null)
}

export function latestSidebarBurrow(): { agentId: string; at: number } | null {
  return lastBurrow
}

export function resetPixelStage(): void {
  setStagedPixelAgentId(null)
  setPendingPixelStage(null)
  lastBurrow = null
  // Keep nextPendingToken monotonic across resets so stale tokens held from
  // before a reset can never collide with and clear a newer switch preview.
}
