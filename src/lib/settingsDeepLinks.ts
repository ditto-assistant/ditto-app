import { requestSettings } from "@/hooks/useHomeScreen"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

// Places inside Settings pages that other pages link to: Ditto Code's
// instructions are a scope of Instructions & style, Teleport is a tab under
// Data controls, and the Ditto handle is a field in the Account profile.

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

/** The Ditto handle field in the Account page's profile form. */
export const DITTO_HANDLE_FIELD_ID = "account-ditto-handle"

let stopHandleFocus: (() => void) | undefined

/** Open the Account page on its Ditto handle field. */
export function openHandleField(): void {
  requestSettings("general")
  stopHandleFocus?.()
  // Until the field has had focus once, it also takes it from whatever a
  // closing dialog gave it back to. After that, only a remount of the form
  // (its queries settling) brings focus back.
  let landed = false
  stopHandleFocus = holdFocusWhileDropped(
    () => {
      const field = document.getElementById(DITTO_HANDLE_FIELD_ID)
      if (field && document.activeElement === field) landed = true
      return field
    },
    { extraDropped: () => !landed, waitThroughTyping: true }
  )
}
