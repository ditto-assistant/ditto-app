import { ArrowUpRight, Play } from "lucide-solid"
import { For, Show } from "solid-js"
import { FLAG_MEMORY_REWIND, rewindYear } from "@/api/rewind"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"

/**
 * Home's door into Rewind. It loads nothing itself: opening the story is what
 * asks the server for it, so Home never starts the year's one model pass on
 * someone's behalf.
 */
export default function RewindCard() {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const enabled = useFeature(FLAG_MEMORY_REWIND)
  const year = rewindYear()
  return (
    <Show when={enabled()}>
      <section class="mt-9" aria-labelledby="home-rewind-title">
        <button
          type="button"
          data-ditto-theme="vermilion"
          data-ditto-mode="dark"
          data-testid="home-rewind"
          onClick={() => surfaces.openRewind()}
          class="group relative flex w-full flex-col overflow-hidden rounded-[26px] bg-[var(--ditto-canvas)] p-6 text-left text-[var(--ditto-ink)] transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary motion-reduce:transition-none sm:p-8"
        >
          <span
            class="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full border-[44px] border-[var(--ditto-action)] opacity-30 transition-transform duration-700 ease-out group-hover:scale-110 motion-reduce:transition-none"
            aria-hidden="true"
          />
          <span class="relative flex gap-1" aria-hidden="true">
            <For each={[0, 1, 2, 3, 4, 5, 6, 7]}>
              {(i) => (
                <span
                  class="h-1 w-6 rounded-full"
                  style={{
                    background:
                      i === 0
                        ? "var(--ditto-action)"
                        : "color-mix(in oklch, var(--ditto-ink) 24%, transparent)",
                  }}
                />
              )}
            </For>
          </span>
          <span class="relative mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--ditto-action)]">
            {t(msg("Rewind"))}
          </span>
          <span
            id="home-rewind-title"
            class="relative mt-2 max-w-[14ch] text-[clamp(2rem,7vw,3rem)] text-[var(--ditto-ink)] font-extrabold leading-[0.95] tracking-[-0.045em]"
          >
            {t(msg("Your {{year}} Rewind is ready"), { year })}
          </span>
          <span class="relative mt-3 max-w-[38ch] text-sm text-[var(--ditto-muted)]">
            {t(
              msg(
                "Your year, as remembered by Ditto: what you kept coming back to, what you changed your mind about, and the goal you let go."
              )
            )}
          </span>
          <span class="relative mt-6 inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-[var(--ditto-action)] px-5 text-sm font-semibold text-[var(--ditto-action-ink)]">
            <Play size={16} />
            {t(msg("Play your Rewind"))}
            <ArrowUpRight
              size={16}
              class="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
            />
          </span>
        </button>
      </section>
    </Show>
  )
}
