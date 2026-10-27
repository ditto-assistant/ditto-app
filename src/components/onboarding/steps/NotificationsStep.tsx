import { Bell } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import {
  nativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import StepFrame from "@/components/onboarding/StepFrame"
import { msg, T, useT } from "@/i18n"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import type { JSX } from "@solidjs/web"

/** Native apps and installed web apps: let finished work and shared files reach you. */
export default function NotificationsStep(props: {
  eyebrow: JSX.Element
  onDone: (granted: boolean) => void
  onSkip: () => void
}) {
  const t = useT()
  const [status, setStatus] = createSignal("")
  const denied = () => nativeNotificationPermission() === "denied"
  const granted = () => nativeNotificationPermission() === "granted"

  const enable = async () => {
    if (denied()) {
      // A web app cannot open its own settings; say where the switch is.
      if (!(await openNativeAppSettings())) {
        setStatus(
          t(
            msg(
              "Notifications are blocked. Allow them for Ditto in your browser or system settings."
            )
          )
        )
      }
      return
    }
    const permission = await requestNativeNotificationPermission()
    if (permission === "granted") {
      props.onDone(true)
      return
    }
    setStatus(
      permission === "denied"
        ? t(
            msg(
              "Notifications are blocked. You can turn them on later in your device settings."
            )
          )
        : t(msg("Notifications are available in the Ditto app."))
    )
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>Keep Ditto close</T>}
      lede={
        <T>
          Get a heads-up when a long task finishes or someone shares something
          with you, even when Ditto is in the background.
        </T>
      }
      primary={
        granted()
          ? { label: <T>Continue</T>, onClick: () => props.onDone(true) }
          : {
              label: denied() ? (
                <T>Open Settings</T>
              ) : (
                <T>Turn on notifications</T>
              ),
              onClick: () => void enable(),
            }
      }
      tertiary={
        granted() ? undefined : { label: <T>Not now</T>, onClick: props.onSkip }
      }
    >
      <div class="flex max-w-md items-center gap-4 rounded-2xl border border-border p-4">
        <span class="flex h-11 w-11 items-center justify-center rounded-xl bg-muted">
          <Bell class="h-5 w-5" aria-hidden="true" />
        </span>
        <span>
          <span class="block text-sm font-semibold">
            <T>Ditto finished your task</T>
          </span>
          <span class="block text-xs text-muted-foreground">
            <T>Your research summary is ready to read.</T>
          </span>
        </span>
      </div>
      <Show when={status()}>
        <p role="status" class="mt-4 text-sm text-muted-foreground">
          {status()}
        </p>
      </Show>
    </StepFrame>
  )
}
