import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import {
  ArrowRight,
  CalendarDays,
  Check,
  Flame,
  FolderKanban,
  Hash,
  MapPin,
  MessageCircle,
  Share2,
  Sparkles,
  User,
  X,
} from "lucide-solid"
import type { EchoKind, EchoQuestion, EchoRound } from "@/api/echo"
import { fetchMemoryByPairID } from "@/api/getSingleMemory"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useEchoAnswer, useEchoToday } from "@/hooks/useEcho"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  choiceForKey,
  echoMark,
  type EchoMark,
  echoRecall,
  echoShareText,
  nextOpenIndex,
  splitPrompt,
} from "./echoModel"
import "./echo.css"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

const KIND_ICON: Record<EchoKind, typeof User> = {
  person: User,
  place: MapPin,
  date: CalendarDays,
  project: FolderKanban,
  number: Hash,
  thing: Sparkles,
}

const KIND_LABEL = {
  person: msg("A person"),
  place: msg("A place"),
  date: msg("A date"),
  project: msg("A project"),
  number: msg("A number"),
  thing: msg("A detail"),
} as const

const memoryDate = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, {
        month: "long",
        day: "numeric",
        year:
          date.getFullYear() === new Date().getFullYear()
            ? undefined
            : "numeric",
      })
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))

function Pips(props: {
  questions: EchoQuestion[]
  current: number
  onSelect: (index: number) => void
}) {
  const t = useT()
  return (
    <ol class="flex items-center gap-1.5" aria-label={t(msg("Progress"))}>
      <For each={props.questions}>
        {(question, index) => {
          const mark = () => echoMark(question)
          return (
            <li class="flex-1">
              <button
                type="button"
                class={cn(
                  "block h-2.5 w-full rounded-full transition-[background-color,transform] duration-200",
                  focus,
                  mark() === "open" && "bg-muted",
                  index() === props.current && "scale-y-150"
                )}
                style={{
                  background:
                    mark() === "right"
                      ? "var(--echo-right)"
                      : mark() === "wrong"
                        ? "var(--echo-wrong)"
                        : mark() === "disputed"
                          ? "var(--echo-maybe)"
                          : index() === props.current
                            ? "var(--foreground)"
                            : undefined,
                }}
                disabled={mark() === "open" && index() !== props.current}
                aria-current={index() === props.current ? "step" : undefined}
                aria-label={t(msg("Question {{n}}"), { n: index() + 1 })}
                onClick={() => props.onSelect(index())}
              />
            </li>
          )
        }}
      </For>
    </ol>
  )
}

export default function EchoSurface() {
  const t = useT()
  const query = useEchoToday()
  const answer = useEchoAnswer()
  const graph = useActiveGraphState()
  const compose = useOptionalComposeContext()
  const round = () => queryData(query)

  const [index, setIndex] = createSignal(0)
  const [pending, setPending] = createSignal<number | null>(null)
  const [correcting, setCorrecting] = createSignal(false)
  const [correction, setCorrection] = createSignal("")
  const [savingCorrection, setSavingCorrection] = createSignal(false)
  // The question whose reveal was earned in THIS visit animates; one loaded
  // already answered (a reload) appears settled.
  const [justAnswered, setJustAnswered] = createSignal<string | null>(null)

  // Land on the first open question once per round (day + graph).
  createEffect(
    () => {
      const r = round()
      return r ? `${r.day}:${graph().kgID}` : ""
    },
    (scope) => {
      const r = round()
      if (!scope || !r) return
      setIndex(nextOpenIndex(r))
    }
  )

  const question = createMemo(() => round()?.questions[index()])
  const finished = () => {
    const r = round()
    return !!r && r.questions.length > 0 && index() >= r.questions.length
  }

  const choose = async (choice: number) => {
    const r = round()
    const q = question()
    if (!r || !q || q.result || pending() !== null) return
    setPending(choice)
    try {
      const next = await answer({ day: r.day, questionId: q.id, choice })
      const result = next.questions.find((x) => x.id === q.id)?.result
      setJustAnswered(q.id)
      setCorrecting(false)
      setCorrection(q.choices[choice] ?? "")
      triggerHaptic(
        result?.correct ? VibrationPatterns.Success : HapticPattern.Error
      )
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't save your answer")) })
    } finally {
      setPending(null)
    }
  }

  const advance = () => {
    const r = round()
    if (!r) return
    setCorrecting(false)
    setIndex((i) => Math.min(i + 1, r.questions.length))
    if (index() >= r.questions.length) triggerHaptic(VibrationPatterns.Complete)
  }

  const openMemory = async (pairId: string) => {
    try {
      const memory = await fetchMemoryByPairID(
        pairId,
        graph().kgID || undefined
      )
      setPendingMemory(memory)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't open this memory")) })
    }
  }

  // Opens Main chat with the correction ready to send. Ditto saves it as a
  // memory through the normal chat path; nothing is written for the person.
  const tellDitto = (text: string) => {
    if (!compose) return
    requestMainAgent()
    if (compose.message().trim()) {
      toast.info(t(msg("Send or clear your unsent message, then try again.")))
    } else {
      compose.setMessage(text)
    }
    requestAnimationFrame(() => compose.focusMainInput())
  }

  const correctionPrompt = (q: EchoQuestion, value: string) => {
    const remembered = q.result ? (q.choices[q.result.answer] ?? "") : ""
    return t(
      msg(
        "Correction for my memory from {{date}}: it was {{value}}, not {{remembered}}. Please update what you remember."
      ),
      { date: memoryDate(q.memory.at), value, remembered }
    )
  }

  const saveCorrection = async () => {
    const r = round()
    const q = question()
    const value = correction().trim()
    if (!r || !q?.result || !value) return
    setSavingCorrection(true)
    try {
      await answer({
        day: r.day,
        questionId: q.id,
        choice: q.result.choice,
        dispute: true,
      })
      setCorrecting(false)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't save your correction")),
      })
    } finally {
      setSavingCorrection(false)
    }
  }

  const share = async (r: EchoRound) => {
    const text = echoShareText(r)
    try {
      if (navigator.share) {
        await navigator.share({ text })
        return
      }
      await navigator.clipboard.writeText(text)
      toast.success(t(msg("Copied your Echo grid")))
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.info(t(msg("Sharing isn't available here")))
    }
  }

  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isTyping(event.target)) return
      const q = question()
      if (!q) return
      if (!q.result) {
        const choice = choiceForKey(event.key, q.choices.length)
        if (choice === null) return
        event.preventDefault()
        void choose(choice)
        return
      }
      if (event.key === "Enter" || event.key === "ArrowRight") {
        if (event.key === "Enter" && event.target instanceof HTMLButtonElement)
          return
        event.preventDefault()
        advance()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div class="echo-scope h-full overflow-y-auto" data-testid="echo-surface">
      <div class="mx-auto flex min-h-full w-full max-w-[680px] flex-col px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <Switch>
          <Match when={query.isError && !round()}>
            <ErrorState
              title={t(msg("Echo isn't ready"))}
              message={t(
                msg(
                  "Today's questions couldn't be built. Try again in a minute."
                )
              )}
              onRetry={() => void query.refetch()}
            />
          </Match>
          <Match when={!round()}>
            <EchoSkeleton />
          </Match>
          <Match when={round()?.notEnough}>
            <div
              class="echo-in mt-16 text-center"
              data-testid="echo-not-enough"
            >
              <Sparkles class="mx-auto size-8 text-muted-foreground" />
              <h1 class="mt-4 text-2xl font-bold tracking-tight">
                {t(msg("Echo needs a few more memories"))}
              </h1>
              <p class="mx-auto mt-2 max-w-sm text-muted-foreground">
                {t(
                  msg(
                    "Keep talking to Ditto. Once there are enough people, places and plans to ask about, your daily round starts here."
                  )
                )}
              </p>
            </div>
          </Match>
          <Match when={round()}>
            {(r) => (
              <>
                <header class="flex items-center justify-between gap-3">
                  <div>
                    <p class="text-xs font-medium text-muted-foreground">
                      {t(msg("A quiz where the answer key is your life"))}
                    </p>
                    <h1 class="mt-0.5 text-[28px] font-extrabold leading-8 tracking-tight">
                      {t(msg("Echo #{{n}}"), { n: r().number })}
                    </h1>
                  </div>
                  <div class="flex items-center gap-2">
                    <span
                      class="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border px-3 text-sm font-semibold tabular-nums"
                      data-testid="echo-streak"
                      aria-label={t(msg("{{n}}-day streak"), {
                        n: r().streak.current,
                      })}
                    >
                      <Flame
                        size={16}
                        aria-hidden="true"
                        class={cn(
                          r().streak.current > 0
                            ? "text-[oklch(68%_0.17_45)]"
                            : "text-muted-foreground"
                        )}
                      />
                      {r().streak.current}
                    </span>
                    <span
                      class="inline-flex min-h-9 items-center rounded-full bg-muted px-3 text-sm font-semibold tabular-nums"
                      data-testid="echo-xp"
                    >
                      {t(msg("{{xp}} XP"), { xp: r().xp })}
                    </span>
                  </div>
                </header>

                <div class="mt-6">
                  <Pips
                    questions={r().questions}
                    current={index()}
                    onSelect={(i) => {
                      setCorrecting(false)
                      setIndex(i)
                    }}
                  />
                </div>

                <Show
                  when={!finished() && question()}
                  fallback={
                    <EchoSummary
                      round={r()}
                      onShare={() => void share(r())}
                      onOpenMemory={(id) => void openMemory(id)}
                      onAsk={compose ? tellDitto : undefined}
                    />
                  }
                >
                  {(q) => (
                    <QuestionCard
                      question={q()}
                      position={index() + 1}
                      total={r().questions.length}
                      pending={pending()}
                      animate={justAnswered() === q().id}
                      correcting={correcting()}
                      correction={correction()}
                      savingCorrection={savingCorrection()}
                      canAsk={!!compose}
                      onChoose={(c) => void choose(c)}
                      onNext={advance}
                      onOpenMemory={() =>
                        q().result && void openMemory(q().result!.pairId)
                      }
                      onStartCorrection={() => setCorrecting(true)}
                      onCancelCorrection={() => setCorrecting(false)}
                      onCorrectionInput={setCorrection}
                      onSaveCorrection={() => void saveCorrection()}
                      onTellDitto={() =>
                        tellDitto(correctionPrompt(q(), correction().trim()))
                      }
                      last={index() + 1 >= r().questions.length}
                    />
                  )}
                </Show>
              </>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  )
}

function EchoSkeleton() {
  return (
    <div class="mt-2 animate-pulse" aria-hidden="true">
      <div class="h-3 w-48 rounded bg-muted" />
      <div class="mt-2 h-8 w-32 rounded bg-muted" />
      <div class="mt-6 h-2.5 w-full rounded-full bg-muted" />
      <div class="mt-6 h-[360px] rounded-[24px] bg-muted/60" />
    </div>
  )
}

interface QuestionCardProps {
  question: EchoQuestion
  position: number
  total: number
  pending: number | null
  animate: boolean
  correcting: boolean
  correction: string
  savingCorrection: boolean
  canAsk: boolean
  last: boolean
  onChoose: (choice: number) => void
  onNext: () => void
  onOpenMemory: () => void
  onStartCorrection: () => void
  onCancelCorrection: () => void
  onCorrectionInput: (value: string) => void
  onSaveCorrection: () => void
  onTellDitto: () => void
}

function QuestionCard(props: QuestionCardProps) {
  const t = useT()
  const parts = () => splitPrompt(props.question.prompt)
  const result = () => props.question.result
  const mark = (): EchoMark => echoMark(props.question)
  const Icon = () => KIND_ICON[props.question.kind]
  const answerText = () => {
    const r = result()
    return r ? (props.question.choices[r.answer] ?? "") : ""
  }
  let nextButton: HTMLButtonElement | undefined
  createEffect(
    () => (props.animate && result() ? props.question.id : ""),
    (id) => {
      if (id)
        requestAnimationFrame(() => nextButton?.focus({ preventScroll: true }))
    }
  )

  return (
    <article
      class="echo-in mt-5 rounded-[24px] border border-border bg-card p-5 sm:p-8"
      data-testid="echo-question"
      data-question-id={props.question.id}
      data-mark={mark()}
    >
      <div class="flex items-center justify-between gap-3 text-xs font-medium text-muted-foreground">
        <span class="inline-flex min-w-0 items-center gap-1.5">
          {(() => {
            const KindIcon = Icon()
            return <KindIcon size={14} aria-hidden="true" />
          })()}
          <span>{t(KIND_LABEL[props.question.kind])}</span>
          <span aria-hidden="true">·</span>
          <span class="truncate">{props.question.subject}</span>
        </span>
        <span class="shrink-0 tabular-nums">
          {t(msg("{{n}} of {{total}}"), {
            n: props.position,
            total: props.total,
          })}
        </span>
      </div>

      <p
        class="mt-5 text-[22px] font-semibold leading-[1.3] tracking-[-0.02em] sm:text-[26px]"
        data-testid="echo-prompt"
      >
        {parts()[0]}
        <Show
          when={result()}
          fallback={
            <span
              class="mx-0.5 inline-block min-w-[4.5em] translate-y-[0.1em] border-b-[3px] border-dashed border-muted-foreground/50 align-baseline"
              aria-label={t(msg("blank"))}
            >
              &nbsp;
            </span>
          }
        >
          <span
            class={cn(
              "mx-0.5 inline-block rounded-lg px-1.5",
              props.animate && "echo-fill"
            )}
            style={{
              color:
                mark() === "right" ? "var(--echo-right)" : "var(--foreground)",
              background:
                mark() === "right"
                  ? "var(--echo-right-bg)"
                  : mark() === "disputed"
                    ? "var(--echo-maybe-bg)"
                    : "var(--echo-wrong-bg)",
            }}
            data-testid="echo-filled"
          >
            {answerText()}
          </span>
        </Show>
        {parts()[1]}
      </p>
      <p class="mt-3 text-sm text-muted-foreground">
        {props.question.memory.source
          ? t(msg("From your memory of {{date}}, via {{source}}"), {
              date: memoryDate(props.question.memory.at),
              source: props.question.memory.source,
            })
          : t(msg("From your memory of {{date}}"), {
              date: memoryDate(props.question.memory.at),
            })}
      </p>

      <div
        class="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        role="group"
        aria-label={t(msg("Choices"))}
      >
        <For each={props.question.choices}>
          {(choice, i) => {
            const state = () => {
              const r = result()
              if (!r) return props.pending === i() ? "pending" : "idle"
              if (i() === r.answer) return "answer"
              if (i() === r.choice) return "missed"
              return "other"
            }
            return (
              <button
                type="button"
                class={cn(
                  "relative flex min-h-14 w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left text-base font-semibold text-foreground transition-[background-color,border-color,opacity,transform] duration-150 disabled:cursor-default",
                  focus,
                  state() === "idle" &&
                    "border-border bg-background hover:border-foreground/30 hover:bg-muted active:scale-[0.98]",
                  state() === "pending" && "border-foreground bg-muted",
                  state() === "other" && "border-border disabled:opacity-45",
                  state() !== "other" && "disabled:opacity-100",
                  state() === "missed" && props.animate && "echo-shake"
                )}
                style={{
                  ...(state() === "answer"
                    ? {
                        "border-color": "var(--echo-right)",
                        background: "var(--echo-right-bg)",
                      }
                    : {}),
                  ...(state() === "missed"
                    ? {
                        "border-color": "var(--echo-wrong)",
                        background: "var(--echo-wrong-bg)",
                      }
                    : {}),
                }}
                disabled={!!result() || props.pending !== null}
                aria-pressed={
                  state() === "pending" || state() === "missed"
                    ? "true"
                    : "false"
                }
                aria-keyshortcuts={String(i() + 1)}
                data-testid="echo-choice"
                data-state={state()}
                onClick={() => props.onChoose(i())}
              >
                <kbd class="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-muted font-sans text-xs font-semibold text-muted-foreground">
                  {i() + 1}
                </kbd>
                <span class="min-w-0 flex-1 break-words">{choice}</span>
                <Show when={state() === "answer"}>
                  <span style={{ color: "var(--echo-right)" }}>
                    <Check size={18} aria-hidden="true" />
                  </span>
                </Show>
                <Show when={state() === "missed"}>
                  <span style={{ color: "var(--echo-wrong)" }}>
                    <X size={18} aria-hidden="true" />
                  </span>
                </Show>
                <Show
                  when={
                    state() === "answer" && props.animate && result()?.correct
                  }
                >
                  <span
                    class="echo-rise pointer-events-none absolute -top-2 right-4 text-sm font-bold"
                    style={{ color: "var(--echo-right)" }}
                    aria-hidden="true"
                  >
                    {t(msg("+{{xp}} XP"), { xp: 10 })}
                  </span>
                </Show>
              </button>
            )
          }}
        </For>
      </div>

      <Show when={result()}>
        {(r) => (
          <section
            class={cn(
              "mt-6 border-t border-border pt-5",
              props.animate && "echo-in"
            )}
            aria-live="polite"
            data-testid="echo-reveal"
          >
            <h2 class="text-lg font-bold tracking-tight">
              <Switch>
                <Match when={r().correct}>{t(msg("You remembered."))}</Match>
                <Match when={r().disputed}>
                  {t(msg("Noted as Ditto's mistake."))}
                </Match>
                <Match when>{t(msg("You forgot this one."))}</Match>
              </Switch>
            </h2>
            <blockquote class="mt-3 rounded-2xl bg-muted/60 px-4 py-3 text-sm leading-relaxed text-foreground/85">
              <p class="line-clamp-5 whitespace-pre-line">{r().excerpt}</p>
            </blockquote>

            <Show when={props.correcting && !r().disputed}>
              <form
                class="echo-in mt-4 flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => {
                  event.preventDefault()
                  props.onSaveCorrection()
                }}
              >
                <label class="sr-only" for="echo-correction">
                  {t(msg("What was it?"))}
                </label>
                <input
                  id="echo-correction"
                  class={cn(
                    "min-h-11 flex-1 rounded-xl border border-border bg-background px-3 text-base",
                    focus
                  )}
                  value={props.correction}
                  placeholder={t(msg("What was it?"))}
                  maxlength={80}
                  autofocus
                  onInput={(event) =>
                    props.onCorrectionInput(event.currentTarget.value)
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Escape") props.onCancelCorrection()
                  }}
                />
                <Button
                  type="submit"
                  class="min-h-11"
                  disabled={!props.correction.trim() || props.savingCorrection}
                >
                  {t(msg("Save correction"))}
                </Button>
              </form>
            </Show>

            <Show when={r().disputed}>
              <p class="mt-4 text-sm text-muted-foreground">
                {t(
                  msg(
                    "It won't count against you. Tell Ditto what it was so your memory gets fixed."
                  )
                )}
              </p>
            </Show>

            <div class="mt-5 flex flex-wrap items-center gap-2">
              <Button
                ref={(el: HTMLButtonElement) => (nextButton = el)}
                class="min-h-11 gap-2 rounded-full px-5"
                onClick={props.onNext}
                data-testid="echo-next"
              >
                {props.last ? t(msg("See results")) : t(msg("Next"))}
                <ArrowRight size={16} aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                class="min-h-11 rounded-full"
                onClick={props.onOpenMemory}
              >
                {t(msg("Open memory"))}
              </Button>
              <Show when={!r().correct && !r().disputed && !props.correcting}>
                <Button
                  variant="ghost"
                  class="min-h-11 rounded-full"
                  onClick={props.onStartCorrection}
                  data-testid="echo-actually"
                >
                  {t(msg("Actually, it was…"))}
                </Button>
              </Show>
              <Show
                when={r().disputed && props.canAsk && props.correction.trim()}
              >
                <Button
                  variant="outline"
                  class="min-h-11 gap-2 rounded-full"
                  onClick={props.onTellDitto}
                >
                  <MessageCircle size={16} aria-hidden="true" />
                  {t(msg("Tell Ditto"))}
                </Button>
              </Show>
            </div>
          </section>
        )}
      </Show>
    </article>
  )
}

function EchoSummary(props: {
  round: EchoRound
  onShare: () => void
  onOpenMemory: (pairId: string) => void
  onAsk?: (text: string) => void
}) {
  const t = useT()
  const recall = () => echoRecall(props.round.subjects)
  const percent = (correct: number, total: number) =>
    total ? Math.round((correct / total) * 100) : 0
  const headline = () => {
    const score = props.round.score
    const total = props.round.questions.length
    if (score === total) return t(msg("Perfect recall."))
    if (score >= total - 2) return t(msg("Sharp memory today."))
    if (score >= total / 2) return t(msg("Solid. A few slipped away."))
    return t(msg("Plenty to rediscover."))
  }
  return (
    <section class="echo-in mt-5" data-testid="echo-summary">
      <div class="rounded-[24px] border border-border bg-card p-6 sm:p-8">
        <p class="text-sm font-medium text-muted-foreground">{headline()}</p>
        <p class="mt-1 flex items-baseline gap-2">
          <span
            class="text-6xl font-extrabold tracking-tight tabular-nums"
            data-testid="echo-score"
          >
            {props.round.score}
          </span>
          <span class="text-2xl font-semibold text-muted-foreground tabular-nums">
            / {props.round.questions.length}
          </span>
        </p>
        <div class="mt-5 flex gap-1.5" aria-hidden="true">
          <For each={props.round.questions}>
            {(q) => (
              <span
                class="size-8 rounded-lg"
                style={{
                  background:
                    echoMark(q) === "right"
                      ? "var(--echo-right)"
                      : echoMark(q) === "disputed"
                        ? "var(--echo-maybe)"
                        : echoMark(q) === "wrong"
                          ? "var(--echo-wrong)"
                          : "var(--muted)",
                }}
              />
            )}
          </For>
        </div>
        <div class="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <span class="inline-flex items-center gap-1.5 font-semibold">
            <Flame
              size={16}
              aria-hidden="true"
              class="text-[oklch(68%_0.17_45)]"
            />
            {t(msg("{{n}}-day streak"), { n: props.round.streak.current })}
          </span>
          <span class="text-muted-foreground">
            {t(msg("Best {{n}}"), { n: props.round.streak.best })}
          </span>
          <span class="text-muted-foreground">
            {t(msg("{{xp}} XP today"), { xp: props.round.xp })}
          </span>
        </div>
        <div class="mt-6 flex flex-wrap gap-2">
          <Button
            class="min-h-11 gap-2 rounded-full px-5"
            onClick={props.onShare}
            data-testid="echo-share"
          >
            <Share2 size={16} aria-hidden="true" />
            {t(msg("Share your grid"))}
          </Button>
          <p class="self-center text-xs text-muted-foreground">
            {t(msg("Squares only. Nothing from your memories is shared."))}
          </p>
        </div>
      </div>

      <Show when={recall().strongest || recall().fading}>
        <div class="mt-4 grid gap-3 sm:grid-cols-2" data-testid="echo-recall">
          <Show when={recall().strongest}>
            {(s) => (
              <div class="rounded-[20px] border border-border p-5">
                <p class="text-xs font-medium text-muted-foreground">
                  {t(msg("Remembered best"))}
                </p>
                <p class="mt-1 font-semibold">
                  {t(msg("You know {{subject}} by heart"), {
                    subject: s().subject,
                  })}
                </p>
                <Meter
                  value={percent(s().correct, s().total)}
                  color="var(--echo-right)"
                />
              </div>
            )}
          </Show>
          <Show when={recall().fading}>
            {(s) => (
              <div class="rounded-[20px] border border-border p-5">
                <p class="text-xs font-medium text-muted-foreground">
                  {t(msg("Fading"))}
                </p>
                <p class="mt-1 font-semibold">
                  {t(msg("Your memory of {{subject}} is fading"), {
                    subject: s().subject,
                  })}
                </p>
                <Meter
                  value={percent(s().correct, s().total)}
                  color="var(--echo-wrong)"
                />
                <Show when={props.onAsk}>
                  <button
                    type="button"
                    class={cn(
                      "mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline",
                      focus
                    )}
                    onClick={() =>
                      props.onAsk?.(
                        t(msg("Remind me what I know about {{subject}}."), {
                          subject: s().subject,
                        })
                      )
                    }
                  >
                    {t(msg("Refresh it with Ditto"))}
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>

      <h2 class="mt-8 text-sm font-semibold text-muted-foreground">
        {t(msg("Today's memories"))}
      </h2>
      <ul class="mt-2 divide-y divide-border">
        <For each={props.round.questions}>
          {(q) => (
            <li>
              <button
                type="button"
                class={cn(
                  "flex min-h-14 w-full items-start gap-3 py-3 text-left",
                  focus
                )}
                onClick={() => {
                  const r = q.result
                  if (r) props.onOpenMemory(r.pairId)
                }}
              >
                <span
                  class="mt-1.5 size-2.5 shrink-0 rounded-full"
                  style={{
                    background:
                      echoMark(q) === "right"
                        ? "var(--echo-right)"
                        : echoMark(q) === "disputed"
                          ? "var(--echo-maybe)"
                          : "var(--echo-wrong)",
                  }}
                  aria-hidden="true"
                />
                <span class="min-w-0 flex-1">
                  <span class="block text-sm leading-snug">
                    {q.result?.reveal ?? q.prompt}
                  </span>
                  <span class="mt-0.5 block text-xs text-muted-foreground">
                    {q.subject} · {memoryDate(q.memory.at)}
                  </span>
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <p class="mt-8 text-center text-sm text-muted-foreground">
        {t(msg("A new Echo is ready tomorrow."))}
      </p>
    </section>
  )
}

function Meter(props: { value: number; color: string }) {
  return (
    <div class="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        class="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${props.value}%`, background: props.color }}
      />
    </div>
  )
}
