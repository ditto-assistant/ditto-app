import { createSignal } from "solid-js"

/**
 * Coordinates the two-phase "zup → zoot" handoff between an agent's sidebar
 * Pixel avatar (Phase 1: burrows down into its slot) and the bottom-right
 * PixelCompanion above the composer (Phase 2: pops up on stage).
 */
const [stagedPixelAgentId, setStagedPixelAgentId] = createSignal<string | null>(
  null
)

// Read imperatively during stage handoffs (no reactive subscription needed).
let lastBurrow: { agentId: string; at: number } | null = null

export { stagedPixelAgentId }

export function pixelStageKeyFor(agent: { id: string; kind?: string }): string {
  return agent.kind === "main" ? "main" : agent.id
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

export function latestSidebarBurrow(): { agentId: string; at: number } | null {
  return lastBurrow
}

export function resetPixelStage(): void {
  setStagedPixelAgentId(null)
  lastBurrow = null
}
