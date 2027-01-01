import type { ThoughtTrainSeedItem } from "@/api/sessions"
import type { AgentToolMode } from "@/components/threads/AgentToolPicker"
import type { PixelColor, PixelShape } from "@/components/shell/PixelAvatar"

interface CreationScope {
  uid: string | undefined
  kgID: string | undefined
  accountVersion: number
}

/** What was filled in for an agent that could not be created. */
export interface FailedAgentCreation {
  scope: CreationScope
  form: {
    title: string
    details: string
    subjects: ThoughtTrainSeedItem[]
    memories: ThoughtTrainSeedItem[]
    notes: ThoughtTrainSeedItem[]
    toolMode: AgentToolMode
    limitedTools: string[] | undefined
    avatar: { color: PixelColor; shape: PixelShape } | undefined
  }
  failure: { title: string; message?: string }
  /**
   * Set when nobody knows whether the agent exists. Sending the same request
   * with the same id again can't make a second one.
   */
  unconfirmed?: { optimisticId: string; request: string }
}

// New agent closes as soon as Create is pressed, so the form is gone by the
// time a failure is known. The next one to open gets it back (DITTO-5280).
// Kept in memory only: it can hold private notes.
let kept: FailedAgentCreation | undefined

export function keepFailedAgentCreation(creation: FailedAgentCreation): void {
  kept = creation
}

/** Only for the account and Space it was typed in. */
export function failedAgentCreationFor(
  scope: CreationScope
): FailedAgentCreation | undefined {
  if (
    !kept ||
    kept.scope.uid !== scope.uid ||
    kept.scope.kgID !== scope.kgID ||
    kept.scope.accountVersion !== scope.accountVersion
  )
    return undefined
  return kept
}

/** Leaves a newer one alone. */
export function forgetFailedAgentCreation(
  creation: FailedAgentCreation | undefined
): void {
  if (creation && kept === creation) kept = undefined
}
