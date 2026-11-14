import type { JSX } from "@solidjs/web"
import { Portal } from "@solidjs/web"
import {
  ArrowRight,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  X,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { type Rewind, type RewindQuote, useRewind } from "@/api/rewind"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  bigNumber,
  CARD_MS,
  CARD_THEMES,
  daysBetween,
  initials,
  type RewindCardKind,
  shortDate,
  sourceLabel,
  sourceShares,
  sparkline,
  storyCards,
  weekDate,
} from "./rewindModel"
import {
  drawShareImage,
  paletteFrom,
  shareImage,
  type ShareSpec,
} from "./rewindShare"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ditto-action)]"
const chrome = `inline-flex size-11 items-center justify-center rounded-full bg-[color-mix(in_oklch,var(--ditto-ink)_12%,transparent)] text-[var(--ditto-ink)] transition-colors hover:bg-[color-mix(in_oklch,var(--ditto-ink)_22%,transparent)] ${focus}`
const enter =
  "animate-in fade-in slide-in-from-bottom-6 fill-mode-both duration-700 ease-out motion-reduce:animate-none"
const eyebrow =
  "text-xs font-semibold uppercase tracking-[0.18em] text-[var(--ditto-action)]"
const headline =
  "text-[clamp(1.75rem,6.2vw,3rem)] font-extrabold leading-[1.02] tracking-[-0.035em]"

/**
 * Rewind: the year, as remembered by Ditto. A full-screen, tap-through story
 * over the shell. It is a surface (`/rewind`), so closing it returns Home
 * with the composer, drafts and scroll exactly where they were.
 */
export default function RewindSurface() {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const query = useRewind()
  const data = () => queryData(query)
  const close = () => surfaces.openChatDirectory()

  return (
    <Portal>
      <div
        class="fixed inset-0 z-[90] overflow-hidden"
        data-ditto-theme="vermilion"
        data-ditto-mode="dark"
        data-testid="rewind-surface"
      >
        <Show
          when={data()}
          fallback={
            <Show
              when={query.isError}
              fallback={<RewindLoading onClose={close} />}
            >
              <RewindProblem
                title={
                  toUserFacingError(query.error, t, {
                    operation: t(msg("Couldn't load your Rewind")),
                  }).title
                }
                body={
                  toUserFacingError(query.error, t, {
                    operation: t(msg("Couldn't load your Rewind")),
                  }).message
                }
                onRetry={() => void query.refetch()}
                onClose={close}
              />
            </Show>
          }
        >
          {(rewind) => (
            <Show
              when={rewind().total > 0}
              fallback={
                <RewindProblem
                  title={t(msg("Nothing to rewind yet"))}
                  body={t(
                    msg(
                      "Rewind tells the story of a year of memories. Talk to Ditto or connect a chat, and it fills in."
                    )
                  )}
                  onClose={close}
                />
              }
            >
              <Story rewind={rewind()} onClose={close} />
            </Show>
          )}
        </Show>
      </div>
    </Portal>
  )
}

function RewindLoading(props: { onClose: () => void }) {
  const t = useT()
  return (
    <div
      class="flex h-full flex-col items-center justify-center gap-6 bg-[var(--ditto-canvas)] px-6 text-center text-[var(--ditto-ink)]"
      role="status"
      data-testid="rewind-loading"
    >
      <button
        type="button"
        class={cn(
          chrome,
          "absolute right-4 top-[max(1rem,env(safe-area-inset-top))]"
        )}
        onClick={props.onClose}
        aria-label={t(msg("Close Rewind"))}
      >
        <X size={20} />
      </button>
      <div class="relative size-28" aria-hidden="true">
        <div class="absolute inset-0 animate-ping rounded-full bg-[var(--ditto-action)] opacity-25 motion-reduce:animate-none" />
        <div class="absolute inset-4 rounded-full bg-[var(--ditto-action)]" />
      </div>
      <p class="text-2xl font-extrabold tracking-tight">
        {t(msg("Rewinding your year"))}
      </p>
      <p class="max-w-[32ch] text-sm text-[var(--ditto-muted)]">
        {t(msg("Counting every memory and finding the moments worth a card."))}
      </p>
    </div>
  )
}

function RewindProblem(props: {
  title: string
  body: string
  onRetry?: () => void
  onClose: () => void
}) {
  const t = useT()
  return (
    <div class="flex h-full flex-col items-center justify-center gap-4 bg-[var(--ditto-canvas)] px-6 text-center text-[var(--ditto-ink)]">
      <p class="text-3xl font-extrabold tracking-tight">{props.title}</p>
      <p class="max-w-[38ch] text-sm text-[var(--ditto-muted)]">{props.body}</p>
      <div class="mt-2 flex gap-2">
        <Show when={props.onRetry}>
          <button
            type="button"
            class={`min-h-11 rounded-full bg-[var(--ditto-action)] px-5 text-sm font-semibold text-[var(--ditto-action-ink)] ${focus}`}
            onClick={() => props.onRetry?.()}
          >
            {t(msg("Try again"))}
          </button>
        </Show>
        <button
          type="button"
          class={`min-h-11 rounded-full px-5 text-sm font-semibold underline-offset-4 hover:underline ${focus}`}
          onClick={props.onClose}
        >
          {t(msg("Back to Home"))}
        </button>
      </div>
    </div>
  )
}

/** The tap-through story: progress bars, gestures, keys and the cards. */
function Story(props: { rewind: Rewind; onClose: () => void }) {
  const t = useT()
  const compose = useOptionalComposeContext()
  const cards = createMemo(() => storyCards(props.rewind))
  const [index, setIndex] = createSignal(0)
  const [elapsed, setElapsed] = createSignal(0)
  const [userPaused, setUserPaused] = createSignal(false)
  const [held, setHeld] = createSignal(false)
  const paused = () => userPaused() || held()
  const kind = () => cards()[Math.min(index(), cards().length - 1)]!
  const theme = () => CARD_THEMES[kind()]
  let root: HTMLDivElement | undefined
  let cardEl: HTMLDivElement | undefined

  const go = (next: number) => {
    const last = cards().length - 1
    setIndex(Math.max(0, Math.min(last, next)))
    setElapsed(0)
  }
  const next = () => {
    if (index() >= cards().length - 1) setElapsed(CARD_MS)
    else go(index() + 1)
  }
  const prev = () => go(index() - 1)

  onSettled(() => {
    root?.focus({ preventScroll: true })
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = now - last
      last = now
      if (!paused() && !document.hidden && index() < cards().length - 1) {
        const value = elapsed() + dt
        if (value >= CARD_MS) go(index() + 1)
        else setElapsed(value)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable='true']")) return
      switch (event.key) {
        case "ArrowRight":
        case "PageDown":
          event.preventDefault()
          next()
          break
        case " ":
          if (target?.closest("button")) return
          event.preventDefault()
          next()
          break
        case "ArrowLeft":
        case "PageUp":
          event.preventDefault()
          prev()
          break
        case "Escape":
          event.preventDefault()
          props.onClose()
          break
        case "p":
        case "k":
          setUserPaused((v) => !v)
          break
      }
    }
    document.addEventListener("keydown", onKey)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("keydown", onKey)
    }
  })

  // Tap left third: back. Tap the rest: forward. Hold: pause. Swipe sideways
  // to move, swipe down to close. Buttons inside a card keep their own taps.
  let start: { x: number; y: number; at: number } | undefined
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  const onPointerDown = (event: PointerEvent) => {
    if ((event.target as HTMLElement).closest("button, a")) return
    start = { x: event.clientX, y: event.clientY, at: Date.now() }
    holdTimer = setTimeout(() => setHeld(true), 220)
  }
  const onPointerUp = (event: PointerEvent) => {
    clearTimeout(holdTimer)
    const s = start
    start = undefined
    if (!s) return
    const wasHeld = held()
    setHeld(false)
    const dx = event.clientX - s.x
    const dy = event.clientY - s.y
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) next()
      else prev()
      return
    }
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
      props.onClose()
      return
    }
    if (wasHeld || Date.now() - s.at > 400) return
    const width = (event.currentTarget as HTMLElement).clientWidth
    if (event.clientX < width * 0.3) prev()
    else next()
  }
  const onPointerCancel = () => {
    clearTimeout(holdTimer)
    start = undefined
    setHeld(false)
  }

  const pickUpGoal = (goal: string) => {
    if (!compose) return
    if (compose.message().trim()) {
      toast.info(t(msg("Send or clear your unsent message, then try again.")))
      return
    }
    props.onClose()
    requestMainAgent()
    compose.setMessage(
      t(msg("I want to pick this goal back up: {{goal}}. Help me restart."), {
        goal,
      })
    )
    requestAnimationFrame(() => compose.focusMainInput())
  }

  const share = async () => {
    if (!cardEl) return
    setUserPaused(true)
    const spec = shareSpec(kind(), props.rewind, t)
    const canvas = drawShareImage(spec, paletteFrom(cardEl))
    const result = await shareImage(
      canvas,
      `ditto-rewind-${props.rewind.year}-${kind()}.png`,
      spec.headline
    )
    if (result === "saved")
      toast.success(t(msg("Image saved. Quotes and names are hidden.")))
  }

  return (
    <div
      ref={(el) => (root = el)}
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      aria-label={t(msg("Rewind {{year}}"), { year: props.rewind.year })}
      class="relative h-full w-full outline-none"
    >
      <div
        ref={(el) => (cardEl = el)}
        data-ditto-theme={theme().theme}
        data-ditto-mode={theme().mode}
        data-rewind-card={kind()}
        class="absolute inset-0 flex select-none flex-col bg-[var(--ditto-canvas)] text-[var(--ditto-ink)] transition-colors duration-500 motion-reduce:transition-none"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerCancel}
      >
        <CardArt kind={kind()} />
        <header class="relative z-10 mx-auto w-full max-w-[560px] px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div class="flex gap-1.5" aria-hidden="true">
            <For each={cards()}>
              {(_, i) => (
                <div class="h-1 flex-1 overflow-hidden rounded-full bg-[color-mix(in_oklch,var(--ditto-ink)_22%,transparent)]">
                  <div
                    class="h-full rounded-full bg-[var(--ditto-ink)]"
                    style={{
                      width:
                        i() < index()
                          ? "100%"
                          : i() > index()
                            ? "0%"
                            : `${Math.min(100, (elapsed() / CARD_MS) * 100)}%`,
                    }}
                  />
                </div>
              )}
            </For>
          </div>
          <div class="mt-3 flex items-center justify-between gap-3">
            <p class="flex items-center gap-2 text-sm font-semibold">
              <Sparkles size={16} class="text-[var(--ditto-action)]" />
              {t(msg("Rewind {{year}}"), { year: props.rewind.year })}
            </p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class={chrome}
                onClick={() => setUserPaused((v) => !v)}
                aria-label={
                  userPaused() ? t(msg("Play story")) : t(msg("Pause story"))
                }
                aria-pressed={userPaused() ? "true" : "false"}
              >
                <Show when={userPaused()} fallback={<Pause size={18} />}>
                  <Play size={18} />
                </Show>
              </button>
              <button
                type="button"
                class={chrome}
                onClick={props.onClose}
                aria-label={t(msg("Close Rewind"))}
                data-testid="rewind-close"
              >
                <X size={20} />
              </button>
            </div>
          </div>
        </header>

        <main
          class="relative z-10 mx-auto flex w-full max-w-[560px] flex-1 flex-col justify-center overflow-hidden px-6 pb-4 sm:px-8"
          aria-live="polite"
        >
          <For each={[`${index()}:${kind()}`]} keyed={(key) => key}>
            {() => (
              <div class="flex flex-col" data-testid={`rewind-card-${kind()}`}>
                <Switch>
                  <Match when={kind() === "total"}>
                    <TotalCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "subjects"}>
                    <SubjectsCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "person"}>
                    <PersonCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "changed"}>
                    <ChangedCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "goal"}>
                    <GoalCard
                      rewind={props.rewind}
                      onPickUp={compose ? pickUpGoal : undefined}
                    />
                  </Match>
                  <Match when={kind() === "week"}>
                    <WeekCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "question"}>
                    <QuestionCard rewind={props.rewind} />
                  </Match>
                  <Match when={kind() === "outro"}>
                    <OutroCard
                      rewind={props.rewind}
                      onReplay={() => go(0)}
                      onClose={props.onClose}
                    />
                  </Match>
                </Switch>
              </div>
            )}
          </For>
        </main>

        <footer class="relative z-10 mx-auto flex w-full max-w-[560px] items-center justify-between gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <p class="text-xs text-[var(--ditto-muted)]">
            {t(msg("{{n}} of {{total}}"), {
              n: index() + 1,
              total: cards().length,
            })}
            <span class="hidden sm:inline">
              {" · "}
              {t(msg("Tap, swipe or use arrow keys"))}
            </span>
          </p>
          <button
            type="button"
            class={`inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--ditto-ink)] px-4 text-sm font-semibold text-[var(--ditto-canvas)] transition-transform active:scale-95 ${focus}`}
            onClick={() => void share()}
            data-testid="rewind-share"
          >
            <Share2 size={16} />
            {t(msg("Share card"))}
          </button>
        </footer>
      </div>
    </div>
  )
}

/** Large, slow shapes behind each card; decorative, so hidden from AT. */
function CardArt(props: { kind: RewindCardKind }) {
  return (
    <div
      class="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
    >
      <div
        class={cn(
          "absolute rounded-full border-[56px] border-[var(--ditto-action)] opacity-20 transition-all duration-1000 ease-out motion-reduce:transition-none",
          {
            total: "-right-40 -top-32 size-[520px]",
            subjects: "-left-48 top-1/3 size-[460px]",
            person: "-right-24 bottom-10 size-[380px]",
            changed: "-left-32 -top-24 size-[420px]",
            goal: "-bottom-48 -right-32 size-[560px]",
            week: "-right-56 top-10 size-[480px]",
            question: "-left-40 -bottom-40 size-[520px]",
            outro: "-right-32 -top-40 size-[600px]",
          }[props.kind]
        )}
      />
    </div>
  )
}

function Receipt(props: { children: JSX.Element }) {
  return (
    <p
      class={cn(
        enter,
        "mt-6 text-xs leading-relaxed text-[var(--ditto-muted)] delay-500"
      )}
      data-testid="rewind-receipt"
    >
      {props.children}
    </p>
  )
}

function QuoteCard(props: {
  quote: RewindQuote
  label: string
  delay?: string
}) {
  const t = useT()
  const source = () => sourceLabel(props.quote.source ?? "chat")
  return (
    <figure
      class={cn(
        enter,
        props.delay,
        "rounded-[22px] bg-[var(--ditto-paper)] p-4 text-[var(--ditto-paper-ink)] shadow-[0_18px_40px_-24px_rgb(0_0_0/0.5)]"
      )}
    >
      <figcaption class="mb-2 flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ditto-paper-muted)]">
        <span>{props.label}</span>
        <span class="normal-case tracking-normal">
          {shortDate(props.quote.at, true)} ·{" "}
          {source().known ? t(source().text) : source().text}
        </span>
      </figcaption>
      <blockquote class="text-[15px] leading-snug">
        “{props.quote.text}”
      </blockquote>
    </figure>
  )
}

function TotalCard(props: { rewind: Rewind }) {
  const t = useT()
  const shares = () => sourceShares(props.rewind.sources)
  const tone = (i: number) =>
    `color-mix(in oklch, var(--ditto-action) ${[100, 70, 45, 28, 16][i] ?? 16}%, var(--ditto-canvas))`
  return (
    <>
      <p class={cn(enter, eyebrow)}>
        {t(msg("Your year, as remembered by Ditto"))}
      </p>
      <p
        class={cn(
          enter,
          "mt-4 text-[clamp(5rem,26vw,10rem)] font-extrabold leading-[0.85] tracking-[-0.06em] text-[var(--ditto-action)] delay-150 tabular-nums"
        )}
        data-testid="rewind-total"
      >
        {bigNumber(props.rewind.total)}
      </p>
      <p class={cn(enter, headline, "mt-3 delay-300")}>
        {t(msg("memories this year."))}
      </p>
      <div
        class={cn(
          enter,
          "mt-8 flex h-4 overflow-hidden rounded-full delay-500"
        )}
        role="img"
        aria-label={shares()
          .map((s) => `${sourceText(s.key, t)} ${s.pct}%`)
          .join(", ")}
      >
        <For each={shares()}>
          {(s, i) => (
            <div
              class="h-full"
              style={{ width: `${s.pct}%`, background: tone(i()) }}
            />
          )}
        </For>
      </div>
      <ul
        class={cn(
          enter,
          "mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm delay-700"
        )}
      >
        <For each={shares()}>
          {(s, i) => (
            <li class="flex items-center gap-2">
              <span
                class="size-2.5 shrink-0 rounded-full"
                style={{ background: tone(i()) }}
              />
              <span class="truncate">{sourceText(s.key, t)}</span>
              <span class="ml-auto font-semibold tabular-nums">{s.pct}%</span>
            </li>
          )}
        </For>
      </ul>
      <Receipt>
        {t(
          msg(
            "Counted, not estimated: every memory recorded from {{from}} to {{to}}."
          ),
          {
            from: shortDate(props.rewind.firstAt ?? props.rewind.from),
            to: shortDate(props.rewind.lastAt ?? props.rewind.to),
          }
        )}
      </Receipt>
    </>
  )
}

function sourceText(key: string, t: ReturnType<typeof useT>) {
  if (key === "other") return t(msg("Everything else"))
  const s = sourceLabel(key)
  return s.known ? t(s.text) : s.text
}

/**
 * The subject hero never breaks inside a word: its size follows the longest
 * word, so "Onboarding" shrinks to fit a phone instead of wrapping mid-word.
 */
function heroSize(label: string): string {
  const longest = Math.max(4, ...label.split(/\s+/).map((w) => w.length))
  const em = 0.62
  return `min(6.5rem, ${(84 / (longest * em)).toFixed(1)}vw, ${Math.round(500 / (longest * em))}px)`
}

function SubjectsCard(props: { rewind: Rewind }) {
  const t = useT()
  const top = () => props.rewind.subjects[0]!
  const rest = () => props.rewind.subjects.slice(1, 6)
  return (
    <>
      <p class={cn(enter, eyebrow)}>{t(msg("What you kept coming back to"))}</p>
      <p
        class={cn(
          enter,
          "mt-5 font-extrabold leading-[0.9] tracking-[-0.05em] text-balance text-[var(--ditto-action)] delay-150"
        )}
        style={{ "font-size": heroSize(top().label) }}
        data-testid="rewind-top-subject"
      >
        {top().label}
      </p>
      <p class={cn(enter, "mt-3 text-lg font-semibold delay-300")}>
        {t(msg("in {{count}} memories"), { count: bigNumber(top().count) })}
      </p>
      <ol class="mt-8 space-y-2">
        <For each={rest()}>
          {(subject, i) => (
            <li
              class={cn(
                enter,
                "flex items-baseline gap-3 border-b border-[color-mix(in_oklch,var(--ditto-ink)_18%,transparent)] pb-2"
              )}
              style={{ "animation-delay": `${400 + i() * 120}ms` }}
            >
              <span class="w-6 text-sm font-semibold tabular-nums text-[var(--ditto-muted)]">
                {i() + 2}
              </span>
              <span class="min-w-0 flex-1 truncate text-[clamp(1.15rem,4.6vw,1.6rem)] font-bold tracking-tight">
                {subject.label}
              </span>
              <span class="text-sm tabular-nums text-[var(--ditto-muted)]">
                {bigNumber(subject.count)}
              </span>
            </li>
          )}
        </For>
      </ol>
      <Receipt>
        {t(
          msg("Ranked by how many of this year's memories touch each subject.")
        )}
      </Receipt>
    </>
  )
}

function PersonCard(props: { rewind: Rewind }) {
  const t = useT()
  const person = () => props.rewind.person!
  return (
    <>
      <p class={cn(enter, eyebrow)}>{t(msg("The person you mention most"))}</p>
      <div
        class={cn(
          enter,
          "mt-8 flex size-36 items-center justify-center rounded-full bg-[var(--ditto-action)] text-6xl font-extrabold text-[var(--ditto-action-ink)] delay-150"
        )}
        aria-hidden="true"
      >
        {person().label.trim().charAt(0).toUpperCase()}
      </div>
      <p
        class={cn(
          enter,
          "mt-6 text-[clamp(3rem,14vw,6rem)] font-extrabold leading-[0.9] tracking-[-0.05em] delay-300"
        )}
        data-testid="rewind-person"
      >
        {person().label}
      </p>
      <p
        class={cn(enter, headline, "mt-4 text-[var(--ditto-muted)] delay-500")}
      >
        {t(msg("came up in {{count}} memories."), {
          count: bigNumber(person().count),
        })}
      </p>
      <Receipt>{t(msg("Shared images show initials only."))}</Receipt>
    </>
  )
}

function ChangedCard(props: { rewind: Rewind }) {
  const t = useT()
  const c = () => props.rewind.changedMind!
  return (
    <>
      <p class={cn(enter, eyebrow)}>{t(msg("Plot twist"))}</p>
      <p class={cn(enter, headline, "mt-4 delay-150")}>
        {t(msg("You changed your mind about"))}{" "}
        <span class="text-[var(--ditto-action)]">{c().topic}</span>
      </p>
      <div class="mt-7 space-y-3">
        <QuoteCard
          quote={c().before}
          label={t(msg("Then"))}
          delay="delay-300"
        />
        <div
          class={cn(
            enter,
            "flex items-center gap-2 pl-4 text-xs font-semibold text-[var(--ditto-muted)] delay-500"
          )}
        >
          <ArrowRight size={14} class="rotate-90" />
          {t(msg("{{days}} days later"), {
            days: daysBetween(c().before.at, c().after.at),
          })}
        </div>
        <QuoteCard quote={c().after} label={t(msg("Now"))} delay="delay-700" />
      </div>
    </>
  )
}

function GoalCard(props: {
  rewind: Rewind
  onPickUp?: (goal: string) => void
}) {
  const t = useT()
  const g = () => props.rewind.droppedGoal!
  return (
    <>
      <p class={cn(enter, eyebrow)}>
        {t(msg("Mentioned {{n}} times, then never again"), {
          n: g().mentions,
        })}
      </p>
      <p
        class={cn(
          enter,
          "mt-5 text-[clamp(2.4rem,11vw,4.75rem)] font-extrabold leading-[0.95] tracking-[-0.045em] text-[var(--ditto-action)] delay-150"
        )}
        data-testid="rewind-goal"
      >
        {g().goal}
      </p>
      <ol class={cn(enter, "mt-7 flex flex-wrap gap-2 delay-300")}>
        <For each={g().quotes}>
          {(quote) => (
            <li class="rounded-full bg-[color-mix(in_oklch,var(--ditto-ink)_12%,transparent)] px-3 py-1.5 text-xs font-semibold tabular-nums">
              {shortDate(quote.at)}
            </li>
          )}
        </For>
      </ol>
      <p
        class={cn(enter, "mt-5 text-base text-[var(--ditto-muted)] delay-500")}
      >
        {t(msg("Last mentioned {{date}}. That was {{days}} days ago."), {
          date: shortDate(g().lastAt),
          days: daysBetween(g().lastAt, props.rewind.to),
        })}
      </p>
      <Show when={props.onPickUp}>
        <button
          type="button"
          class={cn(
            enter,
            `mt-7 inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-[var(--ditto-action)] px-5 text-sm font-semibold text-[var(--ditto-action-ink)] delay-700 ${focus}`
          )}
          onClick={() => props.onPickUp?.(g().goal)}
          data-testid="rewind-pick-up"
        >
          {t(msg("Pick it back up"))}
          <ArrowRight size={16} />
        </button>
      </Show>
    </>
  )
}

function WeekCard(props: { rewind: Rewind }) {
  const t = useT()
  const week = () => props.rewind.busiestWeek!
  const chart = createMemo(() => sparkline(props.rewind.weeks, 320, 120))
  const usual = () => {
    const counts = props.rewind.weeks
      .map((w) => w.count)
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
    if (counts.length < 3) return 0
    const median = counts[Math.floor(counts.length / 2)]!
    return median > 0 ? Math.round((week().count / median) * 10) / 10 : 0
  }
  return (
    <>
      <p class={cn(enter, eyebrow)}>{t(msg("Your busiest week"))}</p>
      <p class={cn(enter, headline, "mt-4 delay-150")}>
        {t(msg("The week of {{date}}"), {
          date: shortDate(weekDate(week().key)),
        })}
      </p>
      <p
        class={cn(
          enter,
          "mt-4 text-[clamp(4rem,20vw,8rem)] font-extrabold leading-[0.85] tracking-[-0.06em] text-[var(--ditto-action)] delay-300 tabular-nums"
        )}
        data-testid="rewind-week-count"
      >
        {bigNumber(week().count)}
      </p>
      <p class={cn(enter, "mt-2 text-lg font-semibold delay-300")}>
        <Show
          when={usual() >= 1.5}
          fallback={t(msg("memories in seven days."))}
        >
          {t(msg("memories in seven days, {{x}}× your usual week."), {
            x: usual(),
          })}
        </Show>
      </p>
      <svg
        viewBox="0 0 320 120"
        class={cn(enter, "mt-8 h-auto w-full delay-500")}
        role="img"
        aria-label={t(msg("Memories per week across the year"))}
      >
        <path d={chart().area} fill="var(--ditto-action)" opacity="0.18" />
        <path
          d={chart().line}
          fill="none"
          stroke="var(--ditto-action)"
          stroke-width="3"
          stroke-linejoin="round"
          stroke-linecap="round"
          pathLength="1"
          class="[stroke-dasharray:1] [stroke-dashoffset:1] motion-safe:animate-[rewind-draw_1.4s_ease-out_0.5s_forwards] motion-reduce:[stroke-dashoffset:0]"
        />
        <Show when={chart().peak}>
          {(peak) => (
            <circle
              cx={peak().x}
              cy={peak().y}
              r="7"
              fill="var(--ditto-ink)"
              stroke="var(--ditto-canvas)"
              stroke-width="3"
            />
          )}
        </Show>
      </svg>
      <style>{"@keyframes rewind-draw{to{stroke-dashoffset:0}}"}</style>
      <div class="mt-1 flex justify-between text-[11px] text-[var(--ditto-muted)]">
        <span>{shortDate(props.rewind.from)}</span>
        <span>{shortDate(props.rewind.to)}</span>
      </div>
    </>
  )
}

function QuestionCard(props: { rewind: Rewind }) {
  const t = useT()
  const q = () => props.rewind.repeatedQuestion!
  return (
    <>
      <p class={cn(enter, eyebrow)}>
        {t(msg("Asked {{n}} times this year"), { n: q().times })}
      </p>
      <p
        class={cn(
          enter,
          "mt-5 text-[clamp(2.2rem,9.5vw,4rem)] font-extrabold leading-[1] tracking-[-0.04em] delay-150"
        )}
        data-testid="rewind-question"
      >
        <span class="text-[var(--ditto-action)]">“</span>
        {q().question}
        <span class="text-[var(--ditto-action)]">”</span>
      </p>
      <div class="mt-7 space-y-3">
        <For each={q().quotes.slice(0, 2)}>
          {(quote, i) => (
            <QuoteCard
              quote={quote}
              label={i() === 0 ? t(msg("First ask")) : t(msg("Again"))}
              delay={i() === 0 ? "delay-300" : "delay-500"}
            />
          )}
        </For>
      </div>
      <Receipt>{t(msg("Next time, ask Ditto to recall the answer."))}</Receipt>
    </>
  )
}

function OutroCard(props: {
  rewind: Rewind
  onReplay: () => void
  onClose: () => void
}) {
  const t = useT()
  const tiles = () =>
    [
      { label: t(msg("memories")), value: bigNumber(props.rewind.total) },
      props.rewind.subjects[0] && {
        label: t(msg("top subject")),
        value: props.rewind.subjects[0].label,
      },
      props.rewind.busiestWeek && {
        label: t(msg("busiest week")),
        value: shortDate(weekDate(props.rewind.busiestWeek.key)),
      },
      props.rewind.sources[0] && {
        label: t(msg("main source")),
        value: sourceText(props.rewind.sources[0].key, t),
      },
    ].filter(Boolean) as { label: string; value: string }[]
  return (
    <>
      <p class={cn(enter, eyebrow)}>{t(msg("That's a wrap"))}</p>
      <p
        class={cn(
          enter,
          "mt-4 text-[clamp(3.25rem,15vw,6.5rem)] font-extrabold leading-[0.88] tracking-[-0.055em] delay-150"
        )}
      >
        {t(msg("That was your {{year}}."), { year: props.rewind.year })}
      </p>
      <div class="mt-8 grid grid-cols-2 gap-3">
        <For each={tiles()}>
          {(tile, i) => (
            <div
              class={cn(
                enter,
                "rounded-[20px] bg-[var(--ditto-paper)] p-4 text-[var(--ditto-paper-ink)]"
              )}
              style={{ "animation-delay": `${300 + i() * 110}ms` }}
            >
              <p class="line-clamp-2 break-words text-lg font-extrabold leading-tight tracking-tight">
                {tile.value}
              </p>
              <p class="mt-0.5 text-xs text-[var(--ditto-paper-muted)]">
                {tile.label}
              </p>
            </div>
          )}
        </For>
      </div>
      <div class={cn(enter, "mt-7 flex flex-wrap gap-2 delay-700")}>
        <button
          type="button"
          class={`inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--ditto-action)] px-5 text-sm font-semibold text-[var(--ditto-action-ink)] ${focus}`}
          onClick={props.onReplay}
        >
          <RotateCcw size={16} />
          {t(msg("Watch again"))}
        </button>
        <button
          type="button"
          class={`min-h-11 rounded-full px-5 text-sm font-semibold hover:underline ${focus}`}
          onClick={props.onClose}
        >
          {t(msg("Done"))}
        </button>
      </div>
      <Receipt>
        {props.rewind.year === new Date().getFullYear()
          ? t(msg("Your Rewind refreshes weekly until the year is over."))
          : t(msg("This Rewind is final for {{year}}."), {
              year: props.rewind.year,
            })}
      </Receipt>
    </>
  )
}

/** What a card may say in public. Quotes become bars; people, initials. */
export function shareSpec(
  kind: RewindCardKind,
  r: Rewind,
  t: ReturnType<typeof useT>
): ShareSpec {
  const footer = t(msg("Rewind {{year}} · remembered by Ditto"), {
    year: r.year,
  })
  const base = { footer, lines: [] as string[], redacted: [] as number[] }
  // The person card's subject is a person wherever it appears: initials only.
  const label = (subject?: { id: string; label: string }) =>
    !subject
      ? ""
      : subject.id === r.person?.id
        ? initials(subject.label)
        : subject.label
  switch (kind) {
    case "total":
      return {
        ...base,
        eyebrow: t(msg("My year, as remembered by Ditto")),
        headline: t(msg("Memories this year")),
        hero: bigNumber(r.total),
        lines: sourceShares(r.sources).map(
          (s) => `${sourceText(s.key, t)} ${s.pct}%`
        ),
      }
    case "subjects":
      return {
        ...base,
        eyebrow: t(msg("What I kept coming back to")),
        headline: t(msg("My top subjects")),
        hero: label(r.subjects[0]),
        lines: r.subjects.slice(1, 5).map((s, i) => `${i + 2}. ${label(s)}`),
      }
    case "person":
      return {
        ...base,
        eyebrow: t(msg("The person I mention most")),
        headline: t(msg("In {{count}} memories"), {
          count: bigNumber(r.person?.count ?? 0),
        }),
        hero: initials(r.person?.label ?? ""),
      }
    case "changed":
      return {
        ...base,
        eyebrow: t(msg("Plot twist")),
        headline: t(msg("I changed my mind about")),
        hero: r.changedMind?.topic ?? "",
        lines: r.changedMind
          ? [
              `${shortDate(r.changedMind.before.at, true)} → ${shortDate(r.changedMind.after.at, true)}`,
            ]
          : [],
        redacted: r.changedMind
          ? [r.changedMind.before.text.length, r.changedMind.after.text.length]
          : [],
      }
    case "goal":
      return {
        ...base,
        eyebrow: t(msg("Mentioned {{n}} times, then never again"), {
          n: r.droppedGoal?.mentions ?? 0,
        }),
        headline: t(msg("A goal I left behind")),
        hero: r.droppedGoal?.goal ?? "",
        lines: r.droppedGoal
          ? [
              t(msg("Last mentioned {{date}}"), {
                date: shortDate(r.droppedGoal.lastAt),
              }),
            ]
          : [],
      }
    case "week":
      return {
        ...base,
        eyebrow: t(msg("My busiest week")),
        headline: r.busiestWeek
          ? t(msg("The week of {{date}}"), {
              date: shortDate(weekDate(r.busiestWeek.key)),
            })
          : "",
        hero: bigNumber(r.busiestWeek?.count ?? 0),
        lines: [t(msg("memories in seven days."))],
      }
    case "question":
      return {
        ...base,
        eyebrow: t(msg("Asked {{n}} times this year"), {
          n: r.repeatedQuestion?.times ?? 0,
        }),
        headline: t(msg("My most repeated question")),
        hero: `${r.repeatedQuestion?.times ?? 0}×`,
        lines: r.repeatedQuestion ? [r.repeatedQuestion.question] : [],
      }
    case "outro":
      return {
        ...base,
        eyebrow: t(msg("That's a wrap")),
        headline: t(msg("That was my {{year}}."), { year: r.year }),
        hero: bigNumber(r.total),
        lines: [
          t(msg("memories")),
          ...(r.subjects[0] ? [label(r.subjects[0])] : []),
        ],
      }
  }
}
