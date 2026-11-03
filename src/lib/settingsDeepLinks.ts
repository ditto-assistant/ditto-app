import { createSignal } from "solid-js"
import { requestSettings } from "@/hooks/useHomeScreen"

// Places inside a Customize page that other pages link to (DITTO-2124):
// Teleport is a section of Ditto Code, and Ditto Code's instructions are a
// scope of Instructions & style. Each request is pending until the target
// page has shown it.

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
let teleportTimer: ReturnType<typeof setTimeout> | undefined
const [teleportPending, setTeleportPending] = createSignal(false)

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

/** Open Ditto Code scrolled to its Teleport section. */
export function openTeleport(): void {
  setTeleportPending(true)
  clearTimeout(teleportTimer)
  teleportTimer = setTimeout(() => setTeleportPending(false), REQUEST_TTL_MS)
  requestSettings("ditto-code")
}

export const teleportRevealPending = teleportPending

export function finishTeleportReveal(): void {
  clearTimeout(teleportTimer)
  setTeleportPending(false)
}
