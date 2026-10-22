import { toast, type ToastId } from "@/lib/toast"
import type { V2NotificationKind } from "@/components/v2/v2Notifications"

/** Legacy names describe retention only. Every event appears in the V2 drawer. */
type NotifySurface = "toast" | "notification" | "both"

export type NotifyInput = {
  id?: string
  kind?: V2NotificationKind
  surface?: NotifySurface
  retention?: "transient" | "history"
  title: string
  body?: string
  href?: string
  severity?: "info" | "warning" | "critical"
  action?: { label: string; onClick: () => unknown }
  cancel?: { label: string; onClick: () => unknown }
  duration?: number
}

/** Client-only feedback. Server-observed work keeps its server notification id
 * and enters through the inbox/socket pipeline, avoiding a second local row. */
export function notify(input: NotifyInput): ToastId {
  const publish =
    input.severity === "critical"
      ? toast.error
      : input.severity === "warning"
        ? toast.warning
        : toast.info
  return publish(input.title, {
    id: input.id === undefined ? undefined : `notify:${input.id}`,
    kind: input.kind,
    description: input.body,
    href: input.href,
    action: input.action,
    cancel: input.cancel,
    duration: input.duration,
    retention:
      input.retention ??
      (input.surface === "notification" || input.surface === "both"
        ? "history"
        : undefined),
  })
}
