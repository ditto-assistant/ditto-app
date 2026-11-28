import { Maximize2, Mic, MicOff, PhoneOff, RotateCcw } from "lucide-solid"
import { createMemo, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  useLiveAgentLabel,
  useLiveCallElapsed,
  useLiveOrbStatus,
  useLiveSessionCaption,
  useReturnToLiveCall,
} from "@/components/live/LiveModeDock"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { msg, useT } from "@/i18n"
import "./PixelLiveControls.css"

/**
 * A minimized live call's controls, grown out of Pixel's side above the chat
 * composer: status, agent, timer and caption, then mute, expand and end.
 *
 * This replaces the floating orb dock on chat surfaces. The orb floated
 * bottom-right over the composer, exactly where Pixel peeks above the rim, so
 * it covered the animated avatar on mobile and narrow web. Here the controls
 * are part of Pixel instead: the pill tucks under Pixel's chin, Pixel stays
 * fully visible, and the pill's edge carries the agent's tint.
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
  const status = useLiveOrbStatus(state)
  const caption = useLiveSessionCaption()
  const agent = useLiveAgentLabel()
  const elapsed = useLiveCallElapsed()
  const returnToCall = useReturnToLiveCall()
  const lost = () => state() === "resume_unavailable"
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
      data-state={state()}
      data-muted={live.isMuted() ? "" : undefined}
      role="group"
      aria-label={t(msg("Live mode"))}
      style={{
        "--pixel-live-tint": props.tint ?? "#5CE1E6",
        "--live-level": String(level()),
      }}
    >
      <div class="pixel-live-text">
        <p class="pixel-live-status">
          <span class="pixel-live-dot" aria-hidden="true" />
          <span
            class="pixel-live-state"
            data-testid="pixel-live-status"
            role="status"
            aria-live="polite"
          >
            {status()}
          </span>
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
        </p>
        <Show
          when={caption()}
          fallback={
            <Show when={agent()}>
              {(name) => (
                <p class="pixel-live-caption" data-testid="pixel-live-agent">
                  {t(msg("with {{agent}}"), { agent: name() })}
                </p>
              )}
            </Show>
          }
        >
          {(text) => (
            <p class="pixel-live-caption" data-testid="pixel-live-caption">
              <span class="sr-only">{": "}</span>
              {text()}
            </p>
          )}
        </Show>
      </div>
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
        class="pixel-live-button"
        onClick={() => returnToCall()}
        aria-label={t(msg("Expand live mode"))}
      >
        <Maximize2 class="h-5 w-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="pixel-live-button pixel-live-end"
        onClick={() => live.stopLiveMode()}
        aria-label={t(msg("End live mode"))}
      >
        <PhoneOff class="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  )
}
