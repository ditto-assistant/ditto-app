import { Show } from "solid-js"
import { Switch } from "@/components/ui/switch"
import { ThemedSelect } from "@/components/ui/themed-select"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import type { WakeWordSensitivity } from "@/lib/wakeWord/detector"
import {
  setWakeWordPreference,
  type WakeWordPreference,
  wakeWordPreference,
  wakeWordScore,
  wakeWordStatus,
} from "@/lib/wakeWord/preferences"

/** "Hey Ditto" hands-free start for Live mode (Settings -> Voice & audio). */
export function WakeWordSettings() {
  const t = useT()
  const auth = useAuth()
  const pref = () => wakeWordPreference(auth.user()?.uid)
  const choose = (next: Partial<WakeWordPreference>) =>
    setWakeWordPreference(auth.user()?.uid, { ...pref(), ...next })
  const signedOut = () => !auth.user()
  const statusText = () => {
    if (signedOut()) return t(msg("Please sign in to use live mode"))
    const status = wakeWordStatus()
    switch (status.kind) {
      case "off":
        return t(msg("Off"))
      case "starting":
        return t(msg("Starting microphone..."))
      case "listening":
        return t(msg("Listening for “Hey Ditto”"))
      case "paused":
        return status.reason === "live"
          ? t(msg("Paused during Live mode"))
          : t(msg("Paused while Ditto is in the background"))
      case "error":
        return status.reason === "permission"
          ? t(
              msg(
                "Microphone access is blocked. Allow it to use the wake word."
              )
            )
          : status.reason === "unsupported"
            ? t(msg("This browser can't run the wake word."))
            : status.reason === "update-desktop"
              ? t(
                  msg(
                    "Update Ditto Desktop to use the wake word. This version can't run it."
                  )
                )
              : t(msg("The wake word stopped. Turn it off and on to retry."))
    }
  }
  const sensitivityOptions = (): {
    value: WakeWordSensitivity
    label: string
  }[] => [
    { value: "low", label: t(msg("Fewer false starts")) },
    { value: "default", label: t(msg("Balanced")) },
    { value: "high", label: t(msg("More responsive")) },
  ]

  return (
    <SettingsGroup
      title={<T>Wake word</T>}
      description={
        <T>
          Say "Hey Ditto" to start Live mode hands-free. Listening runs on this
          device; no audio leaves it until Live mode starts.
        </T>
      }
    >
      <SettingsRow
        title={<T>Listen for "Hey Ditto"</T>}
        description={statusText()}
        tone={wakeWordStatus().kind === "error" ? "warning" : "neutral"}
        ariaLive="polite"
        action={
          <Switch
            checked={pref().enabled}
            disabled={signedOut()}
            onChange={(enabled) => choose({ enabled })}
            aria-label={t(msg("Listen for Hey Ditto"))}
          />
        }
      />
      <Show when={pref().enabled}>
        <SettingsRow
          title={<T>Sensitivity</T>}
          action={
            <ThemedSelect
              value={pref().sensitivity}
              options={sensitivityOptions()}
              onChange={(sensitivity) => choose({ sensitivity })}
              aria-label={t(msg("Wake word sensitivity"))}
            />
          }
        />
        <Show when={wakeWordStatus().kind === "listening"}>
          <div
            class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
            role="meter"
            aria-label={t(msg("Wake word confidence"))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(wakeWordScore() * 100)}
          >
            <div
              class="h-full bg-primary transition-[width] duration-100"
              style={{ width: `${Math.round(wakeWordScore() * 100)}%` }}
            />
          </div>
        </Show>
      </Show>
    </SettingsGroup>
  )
}
