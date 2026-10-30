import { createSignal, merge, onCleanup, onSettled, Show } from "solid-js"
import { V2AppMark } from "@/components/v2/V2Brand"
import V2MobileSidebarWave from "@/components/v2/V2MobileSidebarWave"
import DittoLogo from "./DittoLogo"
import "./brand-wave-banner.css"

export interface BrandWaveBannerProps {
  /** A wide wordmark banner or a square app-icon asset. */
  variant?: "banner" | "square"
  /** Animate the kit wavegrid, or show its matching still. */
  animated?: boolean
  /** Exporters can hold the first frame until their capture is ready. */
  autoplay?: boolean
  /** Keep presentation controls out of exported/static brand assets. */
  showReplay?: boolean
}

/** The same kit marks, palette and wave renderer used by the V2 shell. */
const BrandWaveBanner = (props: BrandWaveBannerProps) => {
  const merged = merge(
    {
      animated: true,
      autoplay: true,
      showReplay: true,
      variant: "banner" as const,
    },
    props
  )
  const [started, setStarted] = createSignal(merged.autoplay)
  const [reducedMotion, setReducedMotion] = createSignal(false)
  const [replay, setReplay] = createSignal(1)
  const isAnimating = () => merged.animated && started() && !reducedMotion()
  let motionQuery: MediaQueryList | undefined

  const play = () => {
    setStarted(true)
    setReplay((value) => value + 1)
  }
  const syncMotion = () => setReducedMotion(motionQuery?.matches ?? false)

  onSettled(() => {
    motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    syncMotion()
    motionQuery.addEventListener("change", syncMotion)
    window.addEventListener("brand-wave:play", play)
  })

  onCleanup(() => {
    motionQuery?.removeEventListener("change", syncMotion)
    window.removeEventListener("brand-wave:play", play)
  })

  return (
    <section
      class={[
        "ditto-wave-banner",
        {
          "is-frozen": !isAnimating(),
          "is-square": merged.variant === "square",
        },
      ]}
      aria-label={
        merged.variant === "square"
          ? "Ditto app icon on a wavegrid"
          : "Ditto wordmark on a wavegrid"
      }
      data-variant={merged.variant}
      data-state={isAnimating() ? "playing" : "frozen"}
    >
      <div class="ditto-wave-banner__field" aria-hidden="true">
        <Show when={isAnimating()}>
          <Show when={replay()} keyed>
            {(playId) => (
              <div data-wave-play={playId}>
                <V2MobileSidebarWave />
              </div>
            )}
          </Show>
        </Show>
      </div>
      <div class="ditto-wave-banner__mark">
        <Show when={started() || !merged.animated || reducedMotion()}>
          <Show
            when={merged.variant === "square"}
            fallback={<DittoLogo size="lg" class="ditto-wave-banner__logo" />}
          >
            <V2AppMark
              size={192}
              label="Ditto"
              class="ditto-wave-banner__app-icon"
            />
          </Show>
        </Show>
      </div>
      <Show when={merged.animated && merged.showReplay && !reducedMotion()}>
        <button
          type="button"
          class="ditto-wave-banner__replay"
          onClick={play}
          aria-label="Replay Ditto banner animation"
        >
          Replay
        </button>
      </Show>
    </section>
  )
}

export default BrandWaveBanner
