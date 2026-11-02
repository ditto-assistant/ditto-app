/**
 * The demo's "open the real app" handoff, for flows that would leave the page
 * for a backend redirect (Stripe checkout, the billing portal). The demo's CSP
 * blocks those form posts (`form-action 'none'`), and a redirect would drop the
 * visitor out of the demo anyway.
 *
 * The landing page's simulator host (landing-astro public/simulator.html) owns
 * the handoff dialog the composer's Send button opens ("Start your own Thread
 * in Ditto") and opens it on DEMO_HANDOFF_EVENT. A bare simulator build
 * (`bun run simulator`) has no host, so it falls back to SimulatorGateDialog.
 */
import { showSimulatorGate } from "./SimulatorGateDialog"

export const DEMO_HANDOFF_EVENT = "ditto:demo:handoff"
/** The landing host's dialog title; present only when that host is mounted. */
const HOST_HANDOFF_TITLE_ID = "demo-handoff-title"

export function showDemoHandoff(): void {
  window.dispatchEvent(new Event(DEMO_HANDOFF_EVENT))
  if (!document.getElementById(HOST_HANDOFF_TITLE_ID)) showSimulatorGate()
}
