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
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import { isNativePlatform } from "@/lib/platform"

const IGNORE_KEY = "ditto.notifications.ignore-permission-prompt"
// Survive shell remounts, but not a new app launch. The preference is per
// installation, not per account, just like the OS permission itself.
let handledThisOpening = false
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
  if (!isNativePlatform()) return null

  const [open, setOpen] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [ready, setReady] = createSignal(false)
  const [error, setError] = createSignal(false)
  let disposed = false
  let listener: PluginListenerHandle | undefined
  let checkVersion = 0
  let returningFromSettings = false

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
          if (!busy()) handledThisOpening = false
          return
        }
        // The OS permission sheet and Settings both leave the foreground.
        // Returning from either must not immediately ask the same question.
        if (returningFromSettings) {
          returningFromSettings = false
          handledThisOpening = true
        }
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
    if (!props.enabled || permission === "granted") setOpen(false)
    if (
      !props.enabled ||
      !ready() ||
      busy() ||
      handledThisOpening ||
      shouldIgnore() ||
      (permission !== "prompt" && permission !== "denied")
    )
      return
    handledThisOpening = true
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
      if (nativeNotificationPermission() === "denied") {
        returningFromSettings = true
        if (await openNativeAppSettings()) setOpen(false)
        else returningFromSettings = false
        return
      }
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
            <Show
              when={nativeNotificationPermission() === "denied"}
              fallback={
                <T>
                  Get notified when replies and tasks are ready, even while
                  Ditto is closed. You can change this in Settings anytime.
                </T>
              }
            >
              <T>
                Notifications are blocked for Ditto. Tap Allow to open your
                device settings and turn them on.
              </T>
            </Show>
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
  handledThisOpening = false
  ignoredForever = false
}
