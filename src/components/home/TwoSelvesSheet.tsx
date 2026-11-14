import { useMutation } from "@tanstack/solid-query"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  History,
  Quote,
  Scale,
  Sprout,
} from "lucide-solid"
import {
  requestTwoSelvesDuel,
  saveTwoSelvesVerdict,
  type TwoSelvesDuel,
  type TwoSelvesReceipt,
  type TwoSelvesSubject,
  type TwoSelvesVerdict,
  type TwoSelvesVerdictResponse,
} from "@/api/twoSelves"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, useT } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { dayMonthYear, monthYear, scrubberModel } from "./twoSelvesModel"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

type Side = "past" | "present"

interface TwoSelvesSheetProps {
  open: boolean
  subject: TwoSelvesSubject | null
  /** Resolved active graph id; undefined for Main. */
  kgID?: string
  onClose: () => void
  /** Open one receipt's memory; the card closes the sheet first. */
  onOpenMemory: (pairID: string) => void
}

// A staged duel costs a model call, so it is kept for the session: opening a
// receipt closes the sheet, and coming back shows the same rounds at once.
const duelCache = new Map<string, TwoSelvesDuel>()
const cacheKey = (subject: TwoSelvesSubject, kgID?: string) =>
  `${kgID ?? "main"}|${subject.subjectId ?? `topic:${subject.topic.toLowerCase()}`}`

/**
 * The duel itself: Past You on the left, Present You on the right, rounds of
 * verified quotes revealed one at a time, a date scrubber that marks where the
 * stance moved, and a ruling that is saved as a new dated memory.
 */
export function TwoSelvesSheet(props: TwoSelvesSheetProps) {
  // One body per opened subject: switching topics remounts it with fresh
  // state, and its setup starts exactly one duel request.
  const scope = () => {
    const s = props.subject
    if (!props.open || !s) return []
    return [s.subjectId ?? `topic:${s.topic}`]
  }
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        class="max-h-[92dvh] gap-0 overflow-y-auto p-0 sm:max-w-3xl"
        data-testid="two-selves-sheet"
      >
        <For each={scope()} keyed={(key) => key}>
          {() => (
            <DuelBody
              subject={props.subject!}
              kgID={props.kgID}
              onClose={props.onClose}
              onOpenMemory={props.onOpenMemory}
            />
          )}
        </For>
      </DialogContent>
    </Dialog>
  )
}

function DuelBody(props: {
  subject: TwoSelvesSubject
  kgID?: string
  onClose: () => void
  onOpenMemory: (pairID: string) => void
}) {
  const t = useT()
  const viewMemory = (pairID: string) => props.onOpenMemory(pairID)
  const subject = props.subject
  const [duel, setDuel] = createSignal<TwoSelvesDuel | null>(null)
  const [failure, setFailure] = createSignal<{
    title: string
    message: string
  } | null>(null)
  const [revealed, setRevealed] = createSignal(1)
  const [active, setActive] = createSignal(0)
  const [verdict, setVerdict] = createSignal<TwoSelvesVerdict | null>(null)
  const [note, setNote] = createSignal("")
  const [saved, setSaved] = createSignal<TwoSelvesVerdictResponse | null>(null)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const load = useMutation(() => ({
    mutationFn: (s: TwoSelvesSubject) => requestTwoSelvesDuel(s, props.kgID),
  }))
  const save = useMutation(() => ({
    mutationFn: (input: Parameters<typeof saveTwoSelvesVerdict>[0]) =>
      saveTwoSelvesVerdict(input, props.kgID),
  }))

  const start = async () => {
    const key = cacheKey(subject, props.kgID)
    const cached = duelCache.get(key)
    if (cached) {
      setDuel(cached)
      setRevealed(cached.rounds.length)
      return
    }
    try {
      const result = await load.mutate(subject)
      duelCache.set(key, result)
      if (!disposed) setDuel(result)
    } catch (error) {
      if (disposed) return
      const ue = toUserFacingError(error, t, {
        operation: t(msg("Couldn't stage this debate")),
      })
      setFailure(
        ue.code === "two_selves_not_enough_history"
          ? {
              title: t(msg("Not enough history yet")),
              message: t(
                msg(
                  "Ditto needs a few months of memories on a topic to hear both sides. Try another one."
                )
              ),
            }
          : ue.code === "two_selves_no_receipts"
            ? {
                title: t(msg("No receipts Ditto can stand behind")),
                message: t(
                  msg(
                    "Ditto only shows quotes it can find word for word in your memories, and none held up. Try another topic."
                  )
                ),
              }
            : { title: ue.title, message: ue.message }
      )
    }
  }
  queueMicrotask(() => void start())

  const scrub = createMemo(() => {
    const d = duel()
    return d ? scrubberModel(d) : null
  })
  const rounds = createMemo(() =>
    (duel()?.rounds ?? []).map((round, index) => ({ ...round, index }))
  )
  const total = () => rounds().length
  const done = () => revealed() >= total() && total() > 0

  const nextRound = () => jumpTo(Math.min(total() - 1, revealed()))
  const jumpTo = (index: number) => {
    if (index < 0) return
    setRevealed((r) => Math.max(r, index + 1))
    setActive(index)
    requestAnimationFrame(() =>
      document.getElementById(`two-selves-round-${index}`)?.scrollIntoView({
        block: "nearest",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      })
    )
  }

  const submit = async () => {
    const d = duel()
    const v = verdict()
    if (!d || !v) return
    try {
      const result = await save.mutate({
        subjectId: d.subjectId,
        topic: d.topic,
        verdict: v,
        note: note().trim() || undefined,
        pastStance: d.pastStance,
        presentStance: d.presentStance,
      })
      setSaved(result)
      // The Save button is gone now; move focus (and the view) to the
      // confirmation instead of letting the dialog drop it at the top.
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(
          '[data-testid="two-selves-saved"]'
        )
        el?.focus({ preventScroll: true })
        el?.scrollIntoView({ block: "center" })
      })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't save your ruling")),
        where: "two-selves",
      })
    }
  }

  const close = () => props.onClose()

  const verdictOptions: Array<{
    id: TwoSelvesVerdict
    label: ReturnType<typeof msg>
    icon: typeof History
  }> = [
    { id: "past", label: msg("Past me was right"), icon: History },
    { id: "present", label: msg("Present me is right"), icon: Sprout },
    { id: "both", label: msg("Both, it's nuanced"), icon: Scale },
  ]

  return (
    <>
      <header class="px-5 pt-6 pb-4 sm:px-8">
        <p class="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          {t(msg("Two selves"))}
        </p>
        <DialogTitle
          class="mt-1 font-extrabold tracking-tight"
          style={{ "font-size": "1.5rem", "min-height": "0" }}
        >
          {duel()?.topic ?? subject.topic ?? t(msg("Your past self"))}
        </DialogTitle>
        <DialogDescription class="mt-1.5 max-w-xl text-sm text-muted-foreground">
          {t(
            msg(
              "Your past self has receipts. Every line below is a quote from your own memories, with the date you said it."
            )
          )}
        </DialogDescription>
      </header>

      <Show
        when={duel()}
        fallback={
          <Show when={failure()} fallback={<DuelSkeleton />}>
            {(f) => (
              <div
                class="mx-5 mb-6 rounded-2xl border border-border bg-muted/40 p-5 sm:mx-8"
                data-testid="two-selves-failure"
              >
                <p class="font-semibold">{f().title}</p>
                <p class="mt-1 text-sm text-muted-foreground">{f().message}</p>
                <Button class="mt-4" variant="outline" onClick={() => close()}>
                  {t(msg("Pick another topic"))}
                </Button>
              </div>
            )}
          </Show>
        }
      >
        {(d) => (
          <div class="pb-6">
            {/* The two selves and where each stood. */}
            <div class="grid grid-cols-2 gap-px border-y border-border bg-border">
              <SelfHeader
                side="past"
                label={t(msg("Past you"))}
                range={rangeLabel(t, scrub()?.pastFrom, scrub()?.pastTo)}
                stance={d().pastStance}
              />
              <SelfHeader
                side="present"
                label={t(msg("Present you"))}
                range={rangeLabel(t, scrub()?.presentFrom, scrub()?.presentTo)}
                stance={d().presentStance}
              />
            </div>

            {/* Timeline scrubber: every memory by date, the shift, and the
                  two memories the current round quotes. */}
            <Show when={scrub()}>
              {(s) => (
                <div
                  class="px-5 pt-5 sm:px-8"
                  data-testid="two-selves-timeline"
                >
                  <div class="relative h-14">
                    <Show when={s().shiftX !== undefined}>
                      <div
                        class="absolute top-0 bottom-3 flex -translate-x-1/2 flex-col items-center"
                        style={{ left: `${s().shiftX}%` }}
                        data-testid="two-selves-shift"
                      >
                        <span class="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-background">
                          {t(msg("Shift · {{when}}"), {
                            when: monthYear(d().shiftAt),
                          })}
                        </span>
                        <span class="w-px flex-1 bg-foreground/60" />
                      </div>
                    </Show>
                    <div class="absolute inset-x-0 bottom-3 h-px bg-border" />
                    <For each={s().dots}>
                      {(dot) => {
                        const isActive = () =>
                          dot.round === active() && dot.round >= 0
                        return (
                          <button
                            type="button"
                            class={cn(
                              "absolute bottom-3 flex size-6 translate-x-[-50%] translate-y-1/2 items-center justify-center rounded-full",
                              dot.round >= 0
                                ? "cursor-pointer"
                                : "pointer-events-none",
                              focus
                            )}
                            style={{ left: `${dot.x}%` }}
                            tabindex={dot.round >= 0 ? 0 : -1}
                            aria-hidden={dot.round >= 0 ? undefined : "true"}
                            aria-label={
                              dot.round >= 0
                                ? t(msg("Round {{n}}, {{date}}"), {
                                    n: dot.round + 1,
                                    date: dayMonthYear(dot.at),
                                  })
                                : undefined
                            }
                            onClick={() => jumpTo(dot.round)}
                          >
                            <span
                              class={cn(
                                "block rounded-full transition-all duration-200 ease-out",
                                dot.side === "past"
                                  ? "border-2 border-muted-foreground bg-background"
                                  : "bg-foreground",
                                isActive()
                                  ? "size-3.5 ring-4 ring-primary/30"
                                  : "size-2"
                              )}
                            />
                          </button>
                        )
                      }}
                    </For>
                  </div>
                  <div class="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                    <span>{monthYear(s().from)}</span>
                    <span>{monthYear(s().to)}</span>
                  </div>
                </div>
              )}
            </Show>

            {/* Rounds. */}
            <ol class="mt-4 space-y-6 px-5 sm:px-8" aria-live="polite">
              <For each={rounds().slice(0, revealed())}>
                {(round) => (
                  <li
                    id={`two-selves-round-${round.index}`}
                    class={cn(
                      "scroll-mt-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-200",
                      active() !== round.index && "opacity-70"
                    )}
                    data-testid="two-selves-round"
                    onFocusIn={() => setActive(round.index)}
                    onPointerEnter={() => setActive(round.index)}
                  >
                    <p class="mb-3 text-center text-xs font-semibold text-muted-foreground">
                      {t(msg("Round {{n}}"), { n: round.index + 1 })}
                      <span aria-hidden="true"> · </span>
                      <span class="text-foreground">{round.point}</span>
                    </p>
                    <div class="flex flex-col gap-3">
                      <ReceiptBubble
                        side="past"
                        receipt={round.past}
                        onOpen={() => viewMemory(round.past.pairId)}
                      />
                      <ReceiptBubble
                        side="present"
                        receipt={round.present}
                        onOpen={() => viewMemory(round.present.pairId)}
                      />
                    </div>
                  </li>
                )}
              </For>
            </ol>

            <Show when={!done()}>
              <div class="mt-6 flex items-center justify-center gap-3 px-5">
                <Button
                  onClick={nextRound}
                  data-testid="two-selves-next"
                  class="min-h-11 rounded-full px-5"
                >
                  {t(msg("Next round"))}
                  <ArrowRight size={16} />
                </Button>
                <span class="text-xs text-muted-foreground tabular-nums">
                  {t(msg("{{n}} of {{total}}"), {
                    n: revealed(),
                    total: total(),
                  })}
                </span>
              </div>
            </Show>

            {/* Ruling. */}
            <Show when={done()}>
              <section
                class="mx-5 mt-8 rounded-[22px] border border-border bg-card/60 p-5 sm:mx-8 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
                aria-labelledby="two-selves-ruling-title"
                data-testid="two-selves-ruling"
              >
                <Show
                  when={saved()}
                  fallback={
                    <>
                      <h3
                        id="two-selves-ruling-title"
                        class="text-lg font-bold tracking-tight"
                      >
                        {t(msg("Who wins?"))}
                      </h3>
                      <p class="mt-1 text-sm text-muted-foreground">
                        {t(
                          msg(
                            "Your ruling becomes a new, dated memory, so Ditto stops quoting the self you outgrew."
                          )
                        )}
                      </p>
                      <div
                        role="radiogroup"
                        aria-labelledby="two-selves-ruling-title"
                        class="mt-4 grid gap-2 sm:grid-cols-3"
                      >
                        <For each={verdictOptions}>
                          {(option) => {
                            const Icon = option.icon
                            return (
                              <button
                                type="button"
                                role="radio"
                                aria-checked={
                                  verdict() === option.id ? "true" : "false"
                                }
                                data-testid={`two-selves-verdict-${option.id}`}
                                style={
                                  verdict() === option.id
                                    ? { color: "var(--background)" }
                                    : undefined
                                }
                                onClick={() => setVerdict(option.id)}
                                class={cn(
                                  "flex min-h-12 items-center gap-2.5 rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition-colors duration-150",
                                  verdict() === option.id
                                    ? "border-foreground bg-foreground text-background"
                                    : "border-border bg-background hover:bg-muted",
                                  focus
                                )}
                              >
                                <Icon size={18} aria-hidden="true" />
                                {t(option.label)}
                              </button>
                            )
                          }}
                        </For>
                      </div>
                      <label class="mt-4 block">
                        <span class="sr-only">
                          {t(msg("Add a note in your own words"))}
                        </span>
                        <textarea
                          class={cn(
                            "min-h-20 w-full resize-none rounded-2xl border border-border bg-background px-4 py-3 text-sm placeholder:text-muted-foreground",
                            focus
                          )}
                          maxlength={400}
                          placeholder={t(
                            msg("Add a line in your own words (optional)")
                          )}
                          onInput={(e) => setNote(e.currentTarget.value)}
                        />
                      </label>
                      <div class="mt-3 flex flex-wrap items-center justify-end gap-3">
                        <Button
                          variant="ghost"
                          class="min-h-11"
                          onClick={() => close()}
                        >
                          {t(msg("Not now"))}
                        </Button>
                        <Button
                          class="min-h-11 rounded-full px-5"
                          disabled={!verdict() || save.isPending}
                          onClick={() => void submit()}
                          data-testid="two-selves-save"
                        >
                          {save.isPending
                            ? t(msg("Saving"))
                            : t(msg("Save my ruling"))}
                        </Button>
                      </div>
                    </>
                  }
                >
                  {(s) => (
                    <div
                      data-testid="two-selves-saved"
                      tabindex={-1}
                      class="outline-none"
                    >
                      <p class="flex items-center gap-2 text-sm font-semibold">
                        <span class="flex size-6 items-center justify-center rounded-full bg-foreground text-background">
                          <Check size={14} aria-hidden="true" />
                        </span>
                        {t(msg("Saved to your memory"))}
                      </p>
                      <blockquote class="mt-3 border-l-2 border-foreground pl-4 text-[15px] leading-relaxed">
                        {s().content}
                      </blockquote>
                      <div class="mt-4 flex flex-wrap justify-end gap-2">
                        <Button
                          variant="outline"
                          class="min-h-11"
                          onClick={() => viewMemory(s().pairId)}
                        >
                          {t(msg("Open memory"))}
                          <ArrowUpRight size={15} />
                        </Button>
                        <Button class="min-h-11" onClick={() => close()}>
                          {t(msg("Done"))}
                        </Button>
                      </div>
                    </div>
                  )}
                </Show>
              </section>
            </Show>
          </div>
        )}
      </Show>
    </>
  )
}

const rangeLabel = (t: ReturnType<typeof useT>, from?: string, to?: string) => {
  const a = from ? monthYear(from) : ""
  const b = to ? monthYear(to) : ""
  if (!a) return b
  if (!b || a === b) return a
  return t(msg("{{from}} to {{to}}"), { from: a, to: b })
}

function SelfHeader(props: {
  side: Side
  label: string
  range: string
  stance: string
}) {
  return (
    <div
      class={cn(
        "bg-background px-5 py-4 sm:px-8",
        props.side === "present" && "text-right"
      )}
      data-testid={`two-selves-self-${props.side}`}
    >
      <p
        class={cn(
          "flex items-center gap-1.5 text-sm font-bold",
          props.side === "present" && "justify-end"
        )}
      >
        <span
          class={cn(
            "inline-block size-2.5 rounded-full",
            props.side === "past"
              ? "border-2 border-muted-foreground"
              : "bg-foreground"
          )}
          aria-hidden="true"
        />
        {props.label}
      </p>
      <p class="mt-0.5 text-xs text-muted-foreground tabular-nums">
        {props.range}
      </p>
      <p class="mt-2 text-sm leading-snug text-pretty">{props.stance}</p>
    </div>
  )
}

function ReceiptBubble(props: {
  side: Side
  receipt: TwoSelvesReceipt
  onOpen: () => void
}) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={() => props.onOpen()}
      data-testid={`two-selves-receipt-${props.side}`}
      // The drawer styles button text; inverted ink must win explicitly.
      style={
        props.side === "present" ? { color: "var(--background)" } : undefined
      }
      data-pair-id={props.receipt.pairId}
      aria-label={t(msg("{{who}}, {{date}}: {{quote}}. Open memory"), {
        who: props.side === "past" ? t(msg("Past you")) : t(msg("Present you")),
        date: dayMonthYear(props.receipt.at),
        quote: props.receipt.quote,
      })}
      class={cn(
        "group relative max-w-[88%] rounded-[20px] px-4 pt-3 pb-2.5 text-left transition-[transform,background-color] duration-150 ease-out active:scale-[0.99] sm:max-w-[72%]",
        props.side === "past"
          ? "self-start rounded-bl-md border border-dashed border-muted-foreground/50 bg-muted/50 text-foreground"
          : "self-end rounded-br-md bg-foreground text-background",
        focus
      )}
    >
      <Quote
        size={14}
        aria-hidden="true"
        class={cn(
          "mb-1",
          props.side === "past" ? "text-muted-foreground" : "opacity-60"
        )}
      />
      <span class="block text-[15px] leading-snug text-pretty">
        {props.receipt.quote}
      </span>
      <span
        class={cn(
          "mt-2 flex items-center gap-1.5 text-[11px] font-medium tabular-nums",
          props.side === "past" ? "text-muted-foreground" : "opacity-70"
        )}
      >
        {dayMonthYear(props.receipt.at)}
        <Show when={props.receipt.source}>
          {(source) => (
            <>
              <span aria-hidden="true">·</span>
              {source()}
            </>
          )}
        </Show>
        <ArrowUpRight
          size={12}
          aria-hidden="true"
          class="ml-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        />
      </span>
    </button>
  )
}

function DuelSkeleton() {
  const t = useT()
  return (
    <div class="px-5 pb-8 sm:px-8" data-testid="two-selves-loading">
      <p class="mb-4 text-sm text-muted-foreground motion-safe:animate-pulse">
        {t(msg("Finding your receipts"))}
      </p>
      <div class="flex flex-col gap-3">
        <div class="h-20 w-[70%] self-start rounded-[20px] bg-muted motion-safe:animate-pulse" />
        <div class="h-20 w-[64%] self-end rounded-[20px] bg-muted motion-safe:animate-pulse" />
        <div class="h-16 w-[58%] self-start rounded-[20px] bg-muted motion-safe:animate-pulse" />
      </div>
    </div>
  )
}
