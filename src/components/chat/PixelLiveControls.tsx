import { Mic, MicOff, Monitor, PhoneOff, RotateCcw } from "lucide-solid"
import { createMemo, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  useLiveAgentLabel,
  useLiveCallElapsed,
  useLiveOrbStatus,
  useLiveSessionNotice,
} from "@/components/live/LiveModeDock"
import { LiveCameraPreview, LiveCameraToggle } from "@/components/VideoPreview"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { msg, useT } from "@/i18n"
import { returnFocusAfterLiveEnd } from "@/lib/liveEndFocus"
import "./PixelLiveControls.css"

/**
 * The call controls above the composer, beside Pixel.
 *
 * This replaces the floating orb dock on chat surfaces. The orb floated
 * bottom-right over the composer, exactly where Pixel peeks above the rim, so
 * it covered the animated avatar on mobile and narrow web. Here the controls
 * are part of the composer and Pixel instead, and Pixel stays fully visible.
 *
 * Rendered by the composer only while useLiveDockView() is "pixel".
 */
export function PixelLiveControls(props: {
  /** The active agent's Pixel tint, for the pill's edge and status dot. */
  tint?: string
}): JSX.Element {
  const t = useT()
  const live = useLiveMode()
  const state = () => live.state()
  const acting = () => !!live.desktopActing?.()
  const status = useLiveOrbStatus(state, acting)
  const agent = useLiveAgentLabel()
  const callLabel = () => {
    const name = agent()
    return name
      ? t(msg("Live mode with {{agent}}"), { agent: name })
      : t(msg("Live mode"))
  }
  const elapsed = useLiveCallElapsed()
  const notice = useLiveSessionNotice()
  const lost = () => state() === "resume_unavailable"
  const desktopAvailable = () => !!live.desktopAvailable?.()
  const computerActive = () => !!live.desktopComputerActive?.()
  const computerEnabled = () =>
    !!live.desktopComputerActive?.() || !!live.desktopComputerEnabled?.()
  const level = createMemo(() => {
    if (live.isMuted() && state() !== "speaking") return 0
    const raw =
      state() === "speaking" ? live.speechAmplitude() : live.amplitude()
    if (!Number.isFinite(raw)) return 0
    return Math.round(Math.max(0, Math.min(1, raw)) * 100) / 100
  })

  return (
    <div
      class="pixel-live-controls"
      data-testid="pixel-live-controls"
      data-state={acting() ? "acting" : state()}
      data-muted={live.isMuted() ? "" : undefined}
      role="group"
      aria-label={callLabel()}
      style={{
        "--pixel-live-tint": props.tint ?? "#5CE1E6",
        "--live-level": String(level()),
      }}
    >
      <div class="absolute inset-x-0 bottom-full">
        <LiveCameraPreview />
        <Show when={notice()}>
          {(message) => (
            <p class="pixel-live-notice" role="status" aria-live="polite">
              {message()}
            </p>
          )}
        </Show>
      </div>
      <div class="pixel-live-status">
        <span class="pixel-live-dot" aria-hidden="true" />
        <span
          class="pixel-live-state"
          data-testid="pixel-live-status"
          role="status"
          aria-live="polite"
        >
          {status()}
        </span>
        <Show when={computerActive()}>
          <span
            class="pixel-live-screen-badge"
            data-testid="pixel-live-screen-badge"
          >
            {t(msg("Seeing screen"))}
          </span>
        </Show>
        <Show when={elapsed()}>
          {(value) => (
            <>
              <span class="sr-only"> </span>
              {/* Outside the live region, so the tick is never announced. */}
              <span class="pixel-live-timer" data-testid="pixel-live-timer">
                {value()}
              </span>
            </>
          )}
        </Show>
      </div>
      <Show when={desktopAvailable()}>
        <button
          type="button"
          class="pixel-live-button"
          data-testid="pixel-live-computer-use"
          data-active={computerEnabled() ? "" : undefined}
          onClick={() => void live.toggleDesktopComputer?.()}
          aria-pressed={computerEnabled() ? "true" : "false"}
          aria-label={
            computerEnabled()
              ? t(msg("Turn off Computer Use"))
              : t(msg("Turn on Computer Use"))
          }
          title={
            computerEnabled()
              ? t(msg("Computer Use is on"))
              : t(msg("Enable Computer Use"))
          }
        >
          <Monitor class="h-5 w-5" aria-hidden="true" />
        </button>
      </Show>
      <LiveCameraToggle class="pixel-live-button" />
      <Show
        when={!lost()}
        fallback={
          <button
            type="button"
            class="pixel-live-button"
            onClick={() => void live.restartLiveMode()}
            aria-label={t(msg("Start new call"))}
          >
            <RotateCcw class="h-5 w-5" aria-hidden="true" />
          </button>
        }
      >
        <button
          type="button"
          class="pixel-live-button"
          data-active={live.isMuted() ? "" : undefined}
          onClick={() => live.toggleMute()}
          aria-pressed={live.isMuted() ? "true" : "false"}
          aria-label={
            live.isMuted()
              ? t(msg("Unmute microphone"))
              : t(msg("Mute microphone"))
          }
        >
          <Show
            when={live.isMuted()}
            fallback={<Mic class="h-5 w-5" aria-hidden="true" />}
          >
            <MicOff class="h-5 w-5" aria-hidden="true" />
          </Show>
        </button>
      </Show>
      <button
        type="button"
        class="pixel-live-button pixel-live-end"
        onClick={(event) => {
          returnFocusAfterLiveEnd(event)
          live.stopLiveMode()
        }}
        aria-label={t(msg("End live mode"))}
      >
        <PhoneOff class="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  )
}
