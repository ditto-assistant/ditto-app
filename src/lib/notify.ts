import { toast } from "sonner-solid"
import {
  upsertV2Notification,
  type V2NotificationKind,
} from "@/components/v2/v2Notifications"

/**
 * One place to decide whether something interrupts you or waits for you.
 *
 * The app has ~640 `toast.*` calls and most of them are right: you clicked
 * something, here is the receipt. A toast is the correct container for
 * feedback about an action you just took, while you are looking at the screen
 * you took it on.
 *
 * A toast is the WRONG container for anything that finishes on its own
 * schedule. It shows for four seconds on whichever screen happens to be open,
 * then is gone forever — and if the tab was in the background, it was never
 * seen at all. Those events need somewhere to WAIT.
 *
 * `notify()` makes that a decision a call site states rather than one it makes
 * by accident:
 *
 *   notify({ kind: "agent_job", surface: "both", title: "…", body: "…" })
 *
 * `surface` is the whole API:
 *   - "toast"        — ephemeral only. The default for direct feedback.
 *   - "notification" — inbox only. Background work nobody is watching.
 *   - "both"         — interrupt now AND keep it. For work the user started
 *                      and may or may not still be watching.
 *
 * SERVER-BACKED EVENTS DO NOT BELONG HERE. Anything the backend can observe
 * (an agent job finishing, a friend request, a share) is delivered as a
 * durable `user_notifications` row and arrives through the socket. Pushing a
 * local copy from the client too would double every row and lose it on
 * reload. This facade is for events only the CLIENT can see — an upload that
 * failed in this tab, a local import that finished, a connector that dropped.
 */

type NotifySurface = "toast" | "notification" | "both"

export type NotifyInput = {
  /** Stable id. Re-notifying with the same id updates in place instead of stacking. */
  id?: string
  kind?: V2NotificationKind
  surface?: NotifySurface
  title: string
  body?: string
  /** Where a tap on the inbox row goes. */
  href?: string
  severity?: "info" | "warning" | "critical"
  /** An inline action on the toast. Toast-only; the inbox row uses `href`. */
  action?: { label: string; onClick: () => void }
  /** Toast duration in ms. Ignored for notification-only. */
  duration?: number
}

let localSequence = 0

function raiseToast(input: NotifyInput): void {
  const options = {
    description: input.body,
    duration: input.duration,
    action: input.action,
  }
  switch (input.severity) {
    case "critical":
      toast.error(input.title, options)
      return
    case "warning":
      toast.warning(input.title, options)
      return
    default:
      toast(input.title, options)
  }
}

/**
 * Raise something for the user's attention on the surface(s) the caller asked
 * for. Safe to call from anywhere — it is a plain function, not a hook, and
 * touches no reactive scope of its own.
 */
export function notify(input: NotifyInput): void {
  const surface = input.surface ?? "toast"

  if (surface === "toast" || surface === "both") {
    raiseToast(input)
  }

  if (surface === "notification" || surface === "both") {
    // `local:` prefix keeps client-only entries from ever colliding with the
    // `srv:` ids of durable rows, so a wholesale server refresh can replace
    // every server entry without touching these.
    const id = `local:${input.id ?? `n${(localSequence += 1)}`}`
    upsertV2Notification({
      id,
      kind: input.kind ?? "system",
      title: input.title,
      body: input.body ?? "",
      href: input.href,
      severity: input.severity ?? "info",
      timestamp: Date.now(),
    })
  }
}
