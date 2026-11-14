import { For, Show } from "solid-js"
import { ArrowRight, Flame } from "lucide-solid"
import type { EchoStatus } from "@/api/echo"
import { useEchoEnabled, useEchoStatus } from "@/hooks/useEcho"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"

// Home's violet card: the same paper/ink pairing as the other Home cards.
const paper = "oklch(91% 0.045 290)"
const ink = "oklch(32% 0.09 285)"
const accent = "oklch(62% 0.15 285)"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

/** Today's Echo on Home: number, streak and one way in. Never generates. */
export default function EchoCard() {
  const t = useT()
  const enabled = useEchoEnabled()
  const status = useEchoStatus()
  const surfaces = useSurfaceCoordinator()
  const data = () => (enabled() ? queryData(status) : undefined)

  const done = (s: EchoStatus) =>
    s.ready && s.score >= 0 && s.streak.playedToday
  const title = (s: EchoStatus) => {
    if (done(s))
      return t(msg("You remembered {{score}} of {{total}} today."), {
        score: s.score,
        total: s.total,
      })
    if (s.started) return t(msg("Your round is waiting where you left it."))
    return t(msg("A quiz where the answer key is your life."))
  }
  const cta = (s: EchoStatus) =>
    done(s)
      ? t(msg("See results"))
      : s.started
        ? t(msg("Keep going"))
        : t(msg("Play today's Echo"))

  return (
    <Show when={data()}>
      {(s) => (
        <section
          class="mt-9"
          aria-labelledby="home-echo-title"
          data-testid="home-echo"
        >
          <button
            type="button"
            class={`group relative flex w-full flex-col gap-5 overflow-hidden rounded-[26px] p-6 text-left transition-transform duration-150 active:scale-[0.99] sm:flex-row sm:items-center sm:justify-between sm:p-8 ${focus}`}
            style={{ background: paper, color: ink }}
            onClick={() => surfaces.openEcho()}
          >
            <div class="min-w-0">
              <p class="text-sm font-semibold opacity-75">
                {t(msg("Echo #{{n}}"), { n: s().number })}
                {s().streak.current > 0
                  ? ` · ${t(msg("{{n}}-day streak"), { n: s().streak.current })}`
                  : ""}
              </p>
              <h2
                id="home-echo-title"
                class="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-[28px]"
              >
                {title(s())}
              </h2>
              <p class="mt-2 text-sm opacity-75">
                {t(msg("Seven questions from your own memories. Two minutes."))}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-4">
              {/* The last seven days of the streak, today last. */}
              <div class="flex items-end gap-1" aria-hidden="true">
                <For each={[6, 5, 4, 3, 2, 1, 0]}>
                  {(daysAgo) => {
                    const lit = () => {
                      const st = s().streak
                      const fromToday = st.playedToday ? daysAgo : daysAgo - 1
                      return fromToday >= 0 && fromToday < st.current
                    }
                    return (
                      <span
                        class="w-2 rounded-full transition-[height,background-color] duration-300"
                        style={{
                          height: daysAgo === 0 ? "28px" : "18px",
                          background: lit()
                            ? accent
                            : "color-mix(in oklch, currentColor 18%, transparent)",
                        }}
                      />
                    )
                  }}
                </For>
              </div>
              <span
                class="inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-bold text-white"
                style={{ background: ink }}
              >
                <Show when={s().streak.current > 0}>
                  <Flame size={16} aria-hidden="true" />
                </Show>
                {cta(s())}
                <ArrowRight
                  size={16}
                  aria-hidden="true"
                  class="transition-transform duration-150 group-hover:translate-x-0.5"
                />
              </span>
            </div>
          </button>
        </section>
      )}
    </Show>
  )
}
