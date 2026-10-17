import { App } from "@capacitor/app"
import type { PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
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

  onMount(() => {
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

  createEffect(() => {
    const permission = nativeNotificationPermission()
    if (!props.enabled || permission === "granted" || permission === "denied")
      setOpen(false)
    if (
      !props.enabled ||
      !ready() ||
      busy() ||
      handledThisLaunch ||
      shouldIgnore() ||
      permission !== "prompt"
    )
      return
    handledThisLaunch = true
    setError(false)
    setOpen(true)
  })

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
    <Dialog
      open={open()}
      onOpenChange={(next) => {
        if (!busy()) setOpen(next)
      }}
    >
      <DialogContent hideCloseButton class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <T>Enable notifications?</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Get notified when replies and tasks are ready, even while Ditto is
              closed. You can change this in Settings anytime.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show when={error()}>
          <p role="alert">
            <T>Couldn't request notification access. Please try again.</T>
          </p>
        </Show>
        <div class="flex flex-col gap-2">
          <Button
            class="min-h-11"
            disabled={busy()}
            onClick={() => void allow()}
          >
            <T>Allow</T>
          </Button>
          <Button
            class="min-h-11"
            variant="outline"
            disabled={busy()}
            onClick={() => setOpen(false)}
          >
            <T>Ignore for now</T>
          </Button>
          <Button
            class="min-h-11"
            variant="ghost"
            disabled={busy()}
            onClick={ignoreForever}
          >
            <T>Ignore forever</T>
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
