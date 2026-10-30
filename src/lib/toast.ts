import {
  dismissV2NotificationPeek,
  enqueueV2NotificationPeek,
  getV2NotificationIds,
  getV2NotificationScopeRevision,
  removeV2Notification,
  setV2NotificationRuntime,
  upsertV2Notification,
  type V2Notification,
  type V2NotificationFeedback,
  type V2NotificationRuntime,
} from "@/components/v2/v2Notifications"
import type { JSX } from "@solidjs/web"

export type ToastId = string | number
export type ToastTypes =
  | V2NotificationFeedback["status"]
  | "normal"
  | "default"
  | "action"
export type ToastAction = {
  label: JSX.Element
  onClick?: (event: MouseEvent) => unknown
}
export type ToastT = {
  id: ToastId
  title?: JSX.Element
  type?: ToastTypes
  description?: JSX.Element
  duration?: number
  dismissible?: boolean
  important?: boolean
  action?: ToastAction
  cancel?: ToastAction
}

/** Compatibility for existing call sites; visual overrides are intentionally
 * ignored because the drawer owns every notification's V2 presentation. */
export type ExternalToast = Omit<ToastT, "id" | "title" | "type"> & {
  id?: ToastId
  retention?: "transient" | "history"
  href?: string
  kind?: V2Notification["kind"]
  progress?: number
  onDismiss?: (toast: ToastT) => void
  onAutoClose?: (toast: ToastT) => void
  icon?: JSX.Element
  position?:
    | "top-left"
    | "top-right"
    | "bottom-left"
    | "bottom-right"
    | "top-center"
    | "bottom-center"
  closeButton?: boolean
  invert?: boolean
  unstyled?: boolean
  style?: JSX.CSSProperties
  actionButtonStyle?: JSX.CSSProperties
  cancelButtonStyle?: JSX.CSSProperties
  className?: string
  descriptionClassName?: string
  classNames?: Partial<Record<string, string>>
}
export type PromiseData<T> = Omit<ExternalToast, "description"> & {
  loading?: JSX.Element
  success?: JSX.Element | ((value: T) => JSX.Element)
  error?: JSX.Element | ((error: unknown) => JSX.Element)
  description?: JSX.Element | ((value: T | unknown) => JSX.Element)
  finally?: () => unknown
}

let sequence = 0
// The session segment prevents receipts from overwriting persisted history
// after a reload; the scope segment rejects a late result from another account.
// getRandomValues also works on the older WKWebView versions we support.
const sessionId = Array.from(
  crypto.getRandomValues(new Uint8Array(16)),
  (byte) => byte.toString(16).padStart(2, "0")
).join("")

function nextId(): string {
  return `receipt-${sessionId}-${getV2NotificationScopeRevision()}-${++sequence}`
}

function issuedScopeFor(id: ToastId): number | undefined {
  const prefix = `receipt-${sessionId}-`
  if (typeof id !== "string" || !id.startsWith(prefix)) return undefined
  return Number(id.slice(prefix.length).split("-")[0])
}

function textContent(value: JSX.Element): string {
  if (value == null || typeof value === "boolean") return ""
  if (typeof value === "string" || typeof value === "number")
    return String(value)
  if (Array.isArray(value)) return value.map(textContent).join("")
  if (typeof value === "function")
    return textContent((value as () => JSX.Element)())
  if (typeof Node !== "undefined" && value instanceof Node)
    return value.textContent ?? ""
  return ""
}

export function toastNotificationId(id: ToastId): string {
  return `feedback:${id}`
}

function publish(
  status: V2NotificationFeedback["status"],
  message: JSX.Element,
  options: ExternalToast = {}
): ToastId {
  const id = options.id ?? nextId()
  const issuedScope = issuedScopeFor(id)
  if (
    issuedScope !== undefined &&
    issuedScope !== getV2NotificationScopeRevision()
  )
    return id
  const notificationId = toastNotificationId(id)
  const retention =
    options.retention ??
    (options.important ||
    status === "error" ||
    status === "warning" ||
    status === "loading"
      ? "history"
      : "transient")
  const simpleReceipt =
    retention === "transient" &&
    (status === "info" || status === "success") &&
    !options.action &&
    !options.cancel &&
    !options.href
  const duration =
    options.duration ??
    (status === "loading"
      ? Infinity
      : simpleReceipt
        ? 3000
        : status === "error" || status === "warning"
          ? 8000
          : 5000)
  const record: ToastT = { ...options, id, title: message, type: status }
  const actions: NonNullable<V2NotificationFeedback["actions"]>[number][] = []
  const handlers: NonNullable<V2NotificationRuntime["actions"]> = {}
  for (const [key, action] of [
    ["action", options.action],
    ["cancel", options.cancel],
  ] as const) {
    if (!action) continue
    actions.push({
      id: key,
      label: textContent(action.label),
      role: key === "action" ? "primary" : "secondary",
    })
    handlers[key] =
      action.onClick ?? (() => dismissV2NotificationPeek(notificationId))
  }
  setV2NotificationRuntime(notificationId, {
    actions: handlers,
    content: { title: message, description: options.description },
    onDismiss: () => options.onDismiss?.(record),
    onAutoClose: () => options.onAutoClose?.(record),
  })
  upsertV2Notification({
    id: notificationId,
    kind: options.kind ?? "system",
    title: textContent(message) || "Notification",
    body: textContent(options.description),
    href: options.href,
    timestamp: Date.now(),
    severity:
      status === "error"
        ? "critical"
        : status === "warning"
          ? "warning"
          : "info",
    feedback: {
      status,
      retention,
      duration,
      dismissible: options.dismissible !== false,
      actions,
      progress: options.progress,
    },
  })
  enqueueV2NotificationPeek(notificationId)
  return id
}

function dismiss(id?: ToastId): ToastId | undefined {
  const ids =
    id === undefined
      ? getV2NotificationIds().filter((id) => id.startsWith("feedback:"))
      : [toastNotificationId(id)]
  for (const notificationId of ids) {
    dismissV2NotificationPeek(notificationId)
    removeV2Notification(notificationId)
  }
  return id
}

function promise<T>(
  work: Promise<T> | (() => Promise<T>),
  options?: PromiseData<T>
): ToastId | undefined {
  if (!options) return undefined
  const revision = getV2NotificationScopeRevision()
  let id = options.id
  const initial = {
    ...options,
    description:
      typeof options.description === "function"
        ? undefined
        : options.description,
  }
  if (options.loading !== undefined)
    id = publish("loading", options.loading, initial)
  const task = Promise.resolve().then(() =>
    typeof work === "function" ? work() : work
  )
  const resolveCopy = (
    copy: JSX.Element | ((value: T) => JSX.Element),
    value: T
  ): JSX.Element =>
    typeof copy === "function"
      ? (copy as (value: T) => JSX.Element)(value)
      : copy
  void task
    .then((value) => {
      if (revision !== getV2NotificationScopeRevision()) return
      if (
        value &&
        typeof value === "object" &&
        "ok" in value &&
        value.ok === false
      ) {
        throw new Error(
          `HTTP error! status: ${"status" in value ? value.status : "unknown"}`
        )
      }
      if (options.success !== undefined) {
        publish("success", resolveCopy(options.success, value), {
          ...initial,
          id,
          description:
            typeof options.description === "function"
              ? options.description(value)
              : options.description,
        })
      } else if (id !== undefined) dismiss(id)
    })
    .catch((error: unknown) => {
      if (revision !== getV2NotificationScopeRevision()) return
      if (options.error !== undefined) {
        const message =
          typeof options.error === "function"
            ? (options.error as (error: unknown) => JSX.Element)(error)
            : options.error
        publish("error", message, {
          ...initial,
          id,
          description:
            typeof options.description === "function"
              ? options.description(error)
              : options.description,
        })
      } else if (id !== undefined) dismiss(id)
    })
    .finally(() => {
      void options.finally?.()
    })
  return id
}

/** Every legacy toast is a drawer row. There is no floating toast host. */
export const toast = Object.assign(
  (message: JSX.Element, options?: ExternalToast): ToastId =>
    publish("info", message, options),
  {
    success: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("success", message, options),
    error: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("error", message, options),
    warning: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("warning", message, options),
    info: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("info", message, options),
    message: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("info", message, options),
    loading: (message: JSX.Element, options?: ExternalToast): ToastId =>
      publish("loading", message, options),
    custom: (
      content: (id: ToastId) => JSX.Element,
      options: ExternalToast = {}
    ): ToastId => {
      const id = options.id ?? nextId()
      return publish("info", content(id), { ...options, id })
    },
    dismiss,
    promise,
  }
)
