import { type Accessor, createSignal } from "solid-js"

/**
 * Counts explicit navigation commands: opening a chat, an agent, a surface
 * or Settings, including one that targets where you already are. The phone
 * home (DITTO-3169) steps aside on each, so a chat opened from a
 * notification, a live action or quick search comes forward instead of
 * opening hidden behind it.
 *
 * Deliberately not derived from the active thread or surface: those also
 * change by themselves (a deleted or unreadable chat falls back to Main, a
 * pending chat takes its saved id), and closing home on those would yank it
 * away from someone browsing it.
 */
const [requests, setRequests] = createSignal(0, { ownedWrite: true })

export const surfaceNavigationRequests: Accessor<number> = requests

export function announceSurfaceNavigation(): void {
  setRequests((count) => count + 1)
}
