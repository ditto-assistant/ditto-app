import {
  type CrossTool,
  type CrossToolIntent,
  isCrossToolIntent,
  SETUP_TOOLS,
  type SetupTool,
} from "@/api/crossTool"

/**
 * The cross-tool setup a paid-ad visitor walks after Terms (DITTO-2748), as
 * data. Each ad leads with a different step, and every path ends only when a
 * connected tool has read the brief, which the backend observes itself.
 *
 * - one-memory (xad-01): choose two tools, save one brief, both read it.
 * - switch-ai (xad-02): say which AI you are leaving and where you continue,
 *   save a handoff, the tool you continue in reads it.
 * - tell-once (xad-05): save the brief first, connect one tool, it reads it.
 */

export type CrossToolStepID =
  | "ct-tools"
  | "ct-brief"
  | "ct-connect"
  | "ct-verify"

export function crossToolStepIDs(intent: CrossToolIntent): CrossToolStepID[] {
  return intent === "tell-once"
    ? ["ct-brief", "ct-tools", "ct-connect", "ct-verify"]
    : ["ct-tools", "ct-brief", "ct-connect", "ct-verify"]
}

/** How many tools to choose and prove: two for one-memory, otherwise one. */
export function toolsToChoose(intent: CrossToolIntent): number {
  return intent === "one-memory" ? 2 : 1
}

export function plannedTools(state: CrossTool | undefined): SetupTool[] {
  return (state?.plan.tools ?? []).filter((tool): tool is SetupTool =>
    SETUP_TOOLS.includes(tool as SetupTool)
  )
}

function connection(state: CrossTool | undefined, tool: string) {
  return state?.connections.find((c) => c.tool === tool)
}

export function isConnected(state: CrossTool | undefined, tool: string) {
  return !!connection(state, tool)?.connectedAt
}

/** When a connected tool's MCP call returned the saved brief, if it has. */
export function retrievedAt(state: CrossTool | undefined, tool: string) {
  return connection(state, tool)?.retrievedAt ?? null
}

/**
 * Whether a step is answered, for resuming: a reload, another device or a
 * later visit starts at the first unanswered step. Connecting is answered when
 * every chosen tool is connected; verifying only by the server's outcome.
 */
export function crossToolStepResolved(
  id: CrossToolStepID,
  state: CrossTool | undefined,
  skipped: boolean
): boolean {
  if (skipped) return true
  if (!state) return false
  const tools = plannedTools(state)
  switch (id) {
    case "ct-tools":
      return tools.length > 0
    case "ct-brief":
      return !!state.brief
    case "ct-connect":
      return tools.length > 0 && tools.every((tool) => isConnected(state, tool))
    case "ct-verify":
      return state.outcome.completed
  }
}

/**
 * The cross-tool intent this visit is about. The landing page's own link wins;
 * then what the server recorded (latest touch, then first); then this
 * browser's note for an account that left before accepting the Terms, when
 * the server could not have recorded anything yet.
 */
export function crossToolIntentFrom(sources: {
  url?: string
  lastTouch?: string
  firstTouch?: string
  local?: string
}): CrossToolIntent | null {
  for (const value of [
    sources.url,
    sources.lastTouch,
    sources.firstTouch,
    sources.local,
  ]) {
    if (isCrossToolIntent(value)) return value
  }
  return null
}
