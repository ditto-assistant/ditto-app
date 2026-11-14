import { For, Show } from "solid-js"
import { ArrowUpRight, Flame, ReceiptText } from "lucide-solid"
import { FLAG_ROAST_RECEIPTS, ROAST_INTENSITIES } from "@/api/roast"
import { INTENSITY_COPY, setRoastPreset } from "@/components/roast/roastModel"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

/** Home entry for Roast with receipts. Opening it never starts a roast. */
export default function RoastHomeCard() {
  const t = useT()
  const enabled = useFeature(FLAG_ROAST_RECEIPTS)
  const surfaces = useSurfaceCoordinator()
  const open = (preset?: (typeof ROAST_INTENSITIES)[number]) => {
    setRoastPreset(preset ?? null)
    surfaces.openRoast()
  }
  return (
    <Show when={enabled()}>
      <section
        class="mt-9 flex flex-col"
        aria-labelledby="home-roast-title"
        data-testid="home-roast"
      >
        <div class="relative flex-1 overflow-hidden rounded-[22px] border border-border/70 bg-card/50 p-5">
          {/* A torn receipt edge along the top: the card's one ornament. */}
          <div
            class="pointer-events-none absolute inset-x-0 top-0 h-2 opacity-70"
            style={{
              "background-image":
                "radial-gradient(circle at 7px 0, var(--background) 4px, transparent 4.5px)",
              "background-size": "14px 8px",
              "background-repeat": "repeat-x",
            }}
            aria-hidden="true"
          />
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="min-w-0 max-w-[52ch]">
              <p class="flex items-center gap-1.5 text-sm text-muted-foreground">
                <ReceiptText size={15} aria-hidden="true" />
                {t(msg("Roast with receipts"))}
              </p>
              <h2
                id="home-roast-title"
                class="mt-1 text-xl font-semibold tracking-tight"
              >
                {t(msg("Get roasted, with receipts"))}
              </h2>
              <p class="mt-1.5 text-sm text-muted-foreground">
                {t(
                  msg(
                    "Every jab cites a dated memory you can open. Sensitive subjects stay out unless you let them in."
                  )
                )}
              </p>
            </div>
            <button
              type="button"
              class={`inline-flex min-h-11 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-medium text-background transition-opacity hover:opacity-90 ${focus}`}
              onClick={() => open()}
              style={{ color: "var(--background)" }}
              data-testid="home-roast-open"
            >
              <Flame size={16} aria-hidden="true" />
              {t(msg("Roast me"))}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <For each={ROAST_INTENSITIES}>
              {(level) => (
                <button
                  type="button"
                  class={`min-h-9 rounded-full border border-border px-3 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`}
                  onClick={() => open(level)}
                  data-testid={`home-roast-${level}`}
                >
                  {t(INTENSITY_COPY[level].label)}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>
    </Show>
  )
}
