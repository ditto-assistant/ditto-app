import { App } from "@capacitor/app"
import type { PluginListenerHandle } from "@capacitor/core"
import { Info, TriangleAlert } from "lucide-solid"
import {
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import { isNativePlatform } from "@/lib/platform"
import { isWebPushSupported } from "@/lib/webPush"

const IGNORE_KEY = "ditto.notifications.ignore-permission-prompt"
// In-memory launch state survives shell remounts and foreground transitions,
// including temporary inactivity from Control Center or the OS permission sheet.
// Only a new JS process may offer the prompt again after Ignore for now.
let handledThisLaunch = false
let ignoredForever = false

function shouldIgnore(): boolean {
  try {
    return ignoredForever || localStorage.getItem(IGNORE_KEY) === "true"
  } catch {
    return ignoredForever
  }
}

export default function NativeNotificationPermissionPrompt(props: {
  enabled: boolean
}) {
  // Capacitor's App plugin reports foreground changes on the web too, so the
  // same prompt serves an installed web app that supports push.
  if (!isNativePlatform() && !isWebPushSupported()) return null

  const [open, setOpen] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [ready, setReady] = createSignal(false)
  const [error, setError] = createSignal(false)
  let disposed = false
  let listener: PluginListenerHandle | undefined
  let checkVersion = 0

  const check = async () => {
    const version = ++checkVersion
    setReady(false)
    await refreshNativeNotificationPermission()
    if (!disposed && version === checkVersion) setReady(true)
  }

  onSettled(() => {
    void (async () => {
      const handle = await App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) {
          ++checkVersion
          setReady(false)
          return
        }
        // Refresh externally changed permission without restarting this launch.
        void check()
      })
      if (disposed) {
        void handle.remove()
        return
      }
      listener = handle
      const state = await App.getState()
      if (!disposed && state.isActive) await check()
    })().catch((cause) => {
      console.warn(
        "[notifications] Unable to initialize permission prompt",
        cause
      )
    })
  })

  createEffect(
    () => ({
      permission: nativeNotificationPermission(),
      enabled: props.enabled,
      ready: ready(),
      busy: busy(),
    }),
    ({ permission, enabled, ready, busy }) => {
      if (!enabled || permission === "granted" || permission === "denied")
        setOpen(false)
      if (
        !enabled ||
        !ready ||
        busy ||
        handledThisLaunch ||
        shouldIgnore() ||
        permission !== "prompt"
      )
        return
      handledThisLaunch = true
      setError(false)
      setOpen(true)
    }
  )

  const ignoreForever = () => {
    ignoredForever = true
    try {
      localStorage.setItem(IGNORE_KEY, "true")
    } catch {
      // Keep the choice for this process if storage is unavailable.
    }
    setOpen(false)
  }

  const allow = async () => {
    if (busy()) return
    setBusy(true)
    setError(false)
    try {
      const permission = await requestNativeNotificationPermission()
      if (permission === "unavailable") setError(true)
      else setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  onCleanup(() => {
    disposed = true
    void listener?.remove()
  })

  return (
    <NativeNotificationPermissionDialog
      open={open()}
      busy={busy()}
      error={error()}
      onOpenChange={setOpen}
      onAllow={allow}
      onIgnore={() => setOpen(false)}
      onIgnoreForever={ignoreForever}
    />
  )
}

/** The production prompt, separated from native permission side effects so
 * simulator review can show the same initial, pending, and failure states. */
export function NativeNotificationPermissionDialog(props: {
  open: boolean
  busy: boolean
  error: boolean
  onOpenChange: (open: boolean) => void
  onAllow: () => void | Promise<void>
  onIgnore: () => void
  onIgnoreForever: () => void
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!props.busy) props.onOpenChange(next)
      }}
    >
      <DialogContent
        hideCloseButton
        class="v2-feedback-dialog sm:max-w-sm"
        aria-busy={props.busy}
      >
        <DialogHeader class="v2-feedback-dialog-header">
          <div class="v2-top-drawer-feedback-heading">
            <span class="v2-top-drawer-feedback-icon">
              <Info size={20} aria-hidden="true" />
            </span>
            <DialogTitle class="v2-top-drawer-feedback-title">
              <T>Enable notifications?</T>
            </DialogTitle>
          </div>
          <DialogDescription class="v2-top-drawer-feedback-description">
            <T>
              Get notified when replies and tasks are ready, even while Ditto is
              closed. You can change this in Settings anytime.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show when={props.error}>
          <div role="alert" class="v2-feedback-dialog-error">
            <TriangleAlert size={20} aria-hidden="true" />
            <p>
              <T>Couldn't request notification access. Please try again.</T>
            </p>
          </div>
        </Show>
        <div class="v2-confirmation-actions flex flex-col items-center gap-2">
          <Button
            variant="ghost"
            class="v2-notification-action is-primary"
            disabled={props.busy}
            onClick={() => void props.onAllow()}
          >
            <span class="v2-notification-action-label">
              <span class="is-reserved" aria-hidden="true">
                <T>Allow notifications</T>
              </span>
              <span class="is-reserved" aria-hidden="true">
                <T>Allowing…</T>
              </span>
              <span class="is-current">
                {props.busy ? <T>Allowing…</T> : <T>Allow notifications</T>}
              </span>
            </span>
          </Button>
          <Button
            class="v2-notification-action"
            variant="ghost"
            disabled={props.busy}
            onClick={props.onIgnore}
          >
            <T>Not now</T>
          </Button>
          <Button
            class="v2-notification-action"
            variant="ghost"
            disabled={props.busy}
            onClick={props.onIgnoreForever}
          >
            <T>Don't ask again</T>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Test-only reset simulating a new app process. */
export function resetNativeNotificationPromptForTests(): void {
  handledThisLaunch = false
  ignoredForever = false
}
