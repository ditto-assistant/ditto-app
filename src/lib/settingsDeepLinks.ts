import { requestSettings } from "@/hooks/useHomeScreen"

// Places inside Settings pages that other pages link to: Ditto Code's
// instructions are a scope of Instructions & style, and Teleport is a tab
// under Data controls.

/**
 * Scope value Instructions & style uses for Ditto Code's instructions. The
 * colon keeps it out of the chat-agent id space, so no agent can collide.
 */
export const DITTO_CODE_INSTRUCTION_SCOPE = "scope:ditto-code"

// A plain value, not a signal: the Instructions page reads it once while it
// mounts, and a signal write there would be a write inside an owned scope.
let requestedInstructionScope: string | null = null
// A request the target page never shows (the leave guard cancelled the
// navigation) expires instead of steering some later, unrelated visit.
const REQUEST_TTL_MS = 10_000
let instructionScopeTimer: ReturnType<typeof setTimeout> | undefined

/** Open Instructions & style with Apply to set to `scope`. */
export function openInstructionScope(scope: string): void {
  requestedInstructionScope = scope
  clearTimeout(instructionScopeTimer)
  instructionScopeTimer = setTimeout(() => {
    requestedInstructionScope = null
  }, REQUEST_TTL_MS)
  requestSettings("instructions")
}

/** The scope a caller asked Instructions & style to open on, once. */
export function takeRequestedInstructionScope(): string | null {
  const scope = requestedInstructionScope
  requestedInstructionScope = null
  clearTimeout(instructionScopeTimer)
  return scope
}

/** Open Teleport under Data controls. */
export function openTeleport(): void {
  requestSettings("teleport")
}
