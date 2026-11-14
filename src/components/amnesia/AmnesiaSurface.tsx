import {
  ArrowUp,
  Bot,
  CalendarDays,
  FileText,
  Hash,
  Mail,
  MessageCircle,
  RotateCcw,
  Send,
  Share2,
  UserRound,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  AMNESIA_MAX_QUESTION,
  type AmnesiaMemory,
  type AmnesiaResult,
  compareWithAndWithoutMemory,
} from "@/api/amnesiaAB"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { msg, useT } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  AMNESIA_FLAG,
  EVERYDAY_QUESTIONS,
  edgeSpace,
  memoryDate,
  memoryNumbers,
  revealSegments,
  revealText,
  type SourceKind,
  sourceKind,
  SUBJECT_QUESTION,
  suggestedQuestions,
  takeAmnesiaQuestion,
  usedMemories,
  wordCount,
} from "./amnesiaModel"
import { shareCardBlob, shareOrDownload } from "./shareImage"

const REVEAL_MS = 1100

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

export function SourceGlyph(props: { kind: SourceKind; size?: number }) {
  const size = () => props.size ?? 13
  const icons: Record<SourceKind, (p: { size: number }) => JSX.Element> = {
    telegram: (p) => <Send size={p.size} aria-hidden="true" />,
    slack: (p) => <Hash size={p.size} aria-hidden="true" />,
    email: (p) => <Mail size={p.size} aria-hidden="true" />,
    calendar: (p) => <CalendarDays size={p.size} aria-hidden="true" />,
    document: (p) => <FileText size={p.size} aria-hidden="true" />,
    agent: (p) => <Bot size={p.size} aria-hidden="true" />,
    chat: (p) => <MessageCircle size={p.size} aria-hidden="true" />,
  }
  return <>{icons[props.kind]({ size: size() })}</>
}

/**
 * Amnesia A/B: one question, two answers from the same model. Left is a
 * stranger with no memory; right is Ditto with the memories it retrieved, and
 * each phrase that came from a memory is tied to that memory's chip.
 */
export default function AmnesiaSurface() {
  const t = useT()
  const enabled = useFeature(AMNESIA_FLAG)
  const graph = useActiveGraphKgID()
  const subjects = useTopSubjects()
  const { viewMemory } = useMemoryViewer()

  const [draft, setDraft] = createSignal("")
  const [result, setResult] = createSignal<AmnesiaResult | null>(null)
  const [pending, setPending] = createSignal<string | null>(null)
  const [errorText, setErrorText] = createSignal<{
    title: string
    message: string
  } | null>(null)
  const [progress, setProgress] = createSignal(1)
  const [active, setActive] = createSignal<string | null>(null)
  const [side, setSide] = createSignal<"stranger" | "ditto">("ditto")
  const [sharing, setSharing] = createSignal(false)
  let controller: AbortController | undefined
  let frame = 0
  let input: HTMLTextAreaElement | undefined

  const suggestions = createMemo(() =>
    suggestedQuestions(
      subjects
        .topSubjects()
        .slice(0, 6)
        .map((s) => s.subjectText),
      {
        subject: (_text, vars) => t(SUBJECT_QUESTION, vars),
        everyday: EVERYDAY_QUESTIONS.map((q) => t(q)),
      }
    )
  )

  const reveal = () => {
    cancelAnimationFrame(frame)
    if (!interfaceSpatialMotionAllowed()) {
      setProgress(1)
      return
    }
    setProgress(0)
    const start = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / REVEAL_MS)
      // Exponential ease-out: quick start, gentle landing.
      setProgress(p === 1 ? 1 : 1 - Math.pow(2, -10 * p))
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  const ask = async (raw: string) => {
    const question = raw.trim()
    const kg = graph()
    if (!question || pending()) return
    if (kg === undefined) {
      toast.info(t(msg("Wait for the workspace to finish loading.")))
      return
    }
    controller?.abort()
    controller = new AbortController()
    setDraft(question)
    setPending(question)
    setErrorText(null)
    setActive(null)
    try {
      const out = await compareWithAndWithoutMemory(
        question,
        kg,
        controller.signal
      )
      setResult(out)
      setSide("ditto")
      reveal()
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return
      const ue = toUserFacingError(error, t, {
        operation: t(msg("Couldn't compare the answers")),
      })
      setErrorText({ title: ue.title, message: ue.message })
      notifyError(error, t, {
        operation: t(msg("Couldn't compare the answers")),
        where: "amnesia-ab",
        onRetry: () => void ask(question),
      })
    } finally {
      setPending(null)
    }
  }

  onSettled(() => {
    const queued = takeAmnesiaQuestion()
    if (queued) void ask(queued)
    else input?.focus({ preventScroll: true })
  })
  onCleanup(() => {
    controller?.abort()
    cancelAnimationFrame(frame)
  })

  const share = async () => {
    const r = result()
    if (!r || sharing()) return
    setSharing(true)
    try {
      const blob = await shareCardBlob(r, {
        without: t(msg("Without memory")),
        withDitto: t(msg("With Ditto")),
        memoriesUsed: t(msg("{{count}} memories shaped this answer"), {
          count: String(r.usedIds.length),
        }),
        footer: t(msg("Same model, same question. heyditto.ai")),
      })
      const outcome = await shareOrDownload(blob, "ditto-with-and-without.png")
      if (outcome === "downloaded")
        toast.success(t(msg("Saved the image. Personal details are hidden.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't make the share image")),
        where: "amnesia-ab-share",
      })
    } finally {
      setSharing(false)
    }
  }

  let touchX: number | null = null

  return (
    <section
      class="h-full w-full overflow-y-auto bg-background text-foreground"
      data-main-surface="amnesia"
      data-testid="amnesia-surface"
      aria-labelledby="amnesia-title"
    >
      <div class="mx-auto w-full max-w-[1120px] px-4 pb-24 pt-6 sm:px-7 lg:px-9">
        <header class="max-w-2xl">
          <p class="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <span class="h-1.5 w-1.5 rounded-full bg-primary" />
            {t(msg("Memory A/B"))}
          </p>
          <h1
            id="amnesia-title"
            class="text-[28px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[34px]"
          >
            {t(msg("Same question. One answer remembers you."))}
          </h1>
          <p class="mt-2 text-sm text-muted-foreground">
            {t(
              msg(
                "Ditto asks the same model twice: once as a stranger, once with what it knows about you. Nothing here is saved to your memory."
              )
            )}
          </p>
        </header>

        <Show
          when={enabled()}
          fallback={
            <p
              role="status"
              class="mt-8 rounded-2xl bg-muted p-5 text-sm text-muted-foreground"
            >
              {t(msg("This comparison isn't turned on for your account yet."))}
            </p>
          }
        >
          <form
            class="mt-6 flex items-end gap-2 rounded-[22px] border border-border bg-card p-2 pl-4 shadow-sm focus-within:border-foreground/40"
            onSubmit={(event) => {
              event.preventDefault()
              void ask(draft())
            }}
          >
            <label for="amnesia-question" class="sr-only">
              {t(msg("Your question"))}
            </label>
            <textarea
              id="amnesia-question"
              ref={input}
              rows={1}
              maxlength={AMNESIA_MAX_QUESTION}
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault()
                  void ask(draft())
                }
              }}
              placeholder={t(
                msg("Ask anything you'd ask a friend who knows you")
              )}
              class="min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base outline-none placeholder:text-muted-foreground"
            />
            <button
              type="submit"
              disabled={!draft().trim() || pending() !== null}
              class={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-40 ${focus}`}
            >
              <ArrowUp size={16} aria-hidden="true" />
              <span>{t(msg("Compare"))}</span>
            </button>
          </form>

          <div
            class="mt-3 flex flex-wrap gap-2"
            role="list"
            aria-label={t(msg("Suggested questions"))}
          >
            <For each={suggestions()} keyed={(s) => s.text}>
              {(suggestion) => (
                <div role="listitem">
                  <button
                    type="button"
                    disabled={pending() !== null}
                    onClick={() => void ask(suggestion().text)}
                    class={`inline-flex min-h-11 items-center rounded-[22px] border border-border px-3.5 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 ${focus}`}
                  >
                    {suggestion().text}
                  </button>
                </div>
              )}
            </For>
          </div>

          <Show when={errorText()}>
            {(e) => (
              <div
                role="alert"
                class="mt-6 rounded-2xl border border-border bg-muted/50 px-4 py-3 text-sm"
              >
                <p class="font-semibold">{e().title}</p>
                <p class="mt-1 text-muted-foreground">{e().message}</p>
              </div>
            )}
          </Show>

          <Show when={pending() !== null || result() !== null}>
            <div class="mt-9">
              <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
                <h2 class="max-w-2xl text-xl font-bold tracking-tight">
                  “{pending() ?? result()?.question}”
                </h2>
                <Show when={result() && !pending()}>
                  <div class="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void ask(result()!.question)}
                      class={`inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground ${focus}`}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      {t(msg("Ask again"))}
                    </button>
                    <button
                      type="button"
                      onClick={() => void share()}
                      disabled={sharing()}
                      class={`inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-3.5 text-sm font-semibold hover:bg-muted ${focus}`}
                    >
                      <Share2 size={15} aria-hidden="true" />
                      {t(msg("Share the split"))}
                    </button>
                  </div>
                </Show>
              </div>

              {/* Phones see one side at a time; swipe or the toggle flips. */}
              <div
                class="mb-3 grid grid-cols-2 rounded-full bg-muted p-1 md:hidden"
                role="tablist"
                aria-label={t(msg("Which answer"))}
              >
                <For each={["stranger", "ditto"] as const} keyed={(s) => s}>
                  {(s) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={side() === s() ? "true" : "false"}
                      onClick={() => setSide(s())}
                      class={cn(
                        `min-h-11 rounded-full text-sm font-semibold transition-colors ${focus}`,
                        side() === s()
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground"
                      )}
                    >
                      {s() === "stranger"
                        ? t(msg("Without memory"))
                        : t(msg("With Ditto"))}
                    </button>
                  )}
                </For>
              </div>

              <div
                class="grid grid-cols-1 gap-4 md:grid-cols-2"
                data-testid="amnesia-split"
                onTouchStart={(event) => {
                  touchX = event.touches[0]?.clientX ?? null
                }}
                onTouchEnd={(event) => {
                  if (touchX === null) return
                  const dx =
                    (event.changedTouches[0]?.clientX ?? touchX) - touchX
                  touchX = null
                  if (Math.abs(dx) < 50) return
                  setSide(dx < 0 ? "ditto" : "stranger")
                }}
              >
                <StrangerPanel
                  hidden={side() !== "stranger"}
                  loading={pending() !== null}
                  text={result()?.stranger ?? ""}
                  progress={progress()}
                />
                <DittoPanel
                  hidden={side() !== "ditto"}
                  loading={pending() !== null}
                  result={result()}
                  progress={progress()}
                  active={active()}
                  onActive={setActive}
                  onOpen={(id) => void viewMemory(id)}
                />
              </div>
              <Show when={result()?.model && !pending()}>
                <p class="mt-3 text-xs text-muted-foreground">
                  {t(
                    msg(
                      "Both answers came from {{model}} with the same instructions. Only the memories differ."
                    ),
                    { model: result()!.model! }
                  )}
                </p>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </section>
  )
}

function PanelSkeleton(props: { label: string }) {
  return (
    <div role="status" aria-live="polite" class="mt-4 space-y-2.5">
      <span class="sr-only">{props.label}</span>
      <div class="h-3.5 w-[92%] animate-pulse rounded bg-foreground/10" />
      <div class="h-3.5 w-[84%] animate-pulse rounded bg-foreground/10" />
      <div class="h-3.5 w-[88%] animate-pulse rounded bg-foreground/10" />
      <div class="h-3.5 w-[60%] animate-pulse rounded bg-foreground/10" />
      <p class="pt-2 text-xs text-muted-foreground" aria-hidden="true">
        {props.label}
      </p>
    </div>
  )
}

function StrangerPanel(props: {
  hidden: boolean
  loading: boolean
  text: string
  progress: number
}) {
  const t = useT()
  const shown = () =>
    revealText(props.text, Math.ceil(wordCount(props.text) * props.progress))
  return (
    <article
      class={cn(
        "flex min-h-[300px] flex-col rounded-[22px] bg-muted/60 p-5 sm:p-6",
        props.hidden && "max-md:hidden"
      )}
      aria-labelledby="amnesia-stranger-label"
      data-testid="amnesia-stranger"
    >
      <header class="flex items-center gap-2.5">
        <span class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foreground/10 text-muted-foreground">
          <UserRound size={16} aria-hidden="true" />
        </span>
        <div>
          <h3
            id="amnesia-stranger-label"
            class="text-sm font-bold tracking-tight"
          >
            {t(msg("Without memory"))}
          </h3>
          <p class="text-xs text-muted-foreground">
            {t(msg("A stranger with the same model"))}
          </p>
        </div>
      </header>
      <Show
        when={!props.loading}
        fallback={<PanelSkeleton label={t(msg("Asking a stranger"))} />}
      >
        <p class="mt-4 whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/75">
          {shown()}
        </p>
      </Show>
    </article>
  )
}

function DittoPanel(props: {
  hidden: boolean
  loading: boolean
  result: AmnesiaResult | null
  progress: number
  active: string | null
  onActive: (id: string | null) => void
  onOpen: (id: string) => void
}) {
  const t = useT()
  const numbers = createMemo(() =>
    props.result ? memoryNumbers(props.result) : new Map<string, number>()
  )
  const total = createMemo(() =>
    (props.result?.segments ?? []).reduce((n, s) => n + wordCount(s.text), 0)
  )
  const segments = createMemo(() =>
    revealSegments(
      (props.result?.segments ?? []).map((s, index) => ({ ...s, index })),
      Math.ceil(total() * props.progress)
    )
  )
  const used = createMemo(() =>
    props.result ? usedMemories(props.result) : []
  )
  return (
    <article
      class={cn(
        "flex min-h-[300px] flex-col rounded-[22px] border border-border bg-card p-5 shadow-sm sm:p-6",
        props.hidden && "max-md:hidden"
      )}
      aria-labelledby="amnesia-ditto-label"
      data-testid="amnesia-ditto"
    >
      <header class="flex items-center gap-2.5">
        <span class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <span class="text-[13px] font-extrabold">D</span>
        </span>
        <div>
          <h3 id="amnesia-ditto-label" class="text-sm font-bold tracking-tight">
            {t(msg("With Ditto"))}
          </h3>
          <p class="text-xs text-muted-foreground">
            <Show
              when={props.result && !props.loading}
              fallback={t(msg("Your memory, same model"))}
            >
              {t(msg("{{used}} of {{found}} memories found shaped this"), {
                used: String(props.result!.usedIds.length),
                found: String(props.result!.memories.length),
              })}
            </Show>
          </p>
        </div>
      </header>
      <Show
        when={!props.loading}
        fallback={<PanelSkeleton label={t(msg("Searching your memory"))} />}
      >
        <p
          class="mt-4 whitespace-pre-wrap text-[15px] leading-relaxed"
          data-testid="amnesia-ditto-answer"
        >
          <For each={segments()} keyed={(s) => s.index}>
            {(segment) => (
              <Show
                when={segment().memoryIds.length > 0}
                fallback={<span>{segment().shown}</span>}
              >
                {/* Spacing stays outside the highlight so the citation
                    number sits against the phrase it belongs to. */}
                {edgeSpace(segment().shown).lead}
                <mark
                  class={cn(
                    "rounded-[4px] px-0.5 text-foreground underline decoration-1 underline-offset-[5px] transition-colors duration-200 [box-decoration-break:clone]",
                    segment().memoryIds.includes(props.active ?? "")
                      ? "bg-foreground/20 decoration-foreground"
                      : "bg-foreground/[0.07] decoration-foreground/35"
                  )}
                  data-memory-ids={segment().memoryIds.join(" ")}
                  onMouseEnter={() => props.onActive(segment().memoryIds[0])}
                  onMouseLeave={() => props.onActive(null)}
                >
                  {edgeSpace(segment().shown).core}
                  <Show when={segment().shown === segment().text}>
                    <sup class="ml-0.5 text-[10px] font-semibold text-muted-foreground">
                      {segment()
                        .memoryIds.map((id) => numbers().get(id) ?? 0)
                        .filter((n) => n > 0)
                        .sort((a, b) => a - b)
                        .join(",")}
                    </sup>
                  </Show>
                </mark>
                {edgeSpace(segment().shown).trail}
              </Show>
            )}
          </For>
        </p>
        <Show when={used().length > 0}>
          <div class="mt-auto pt-5">
            <h4 class="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {t(msg("Memories behind this answer"))}
            </h4>
            <ul class="grid grid-cols-1 gap-1.5" data-testid="amnesia-chips">
              <For each={used()} keyed={(m) => m.id}>
                {(memory) => (
                  <li>
                    <MemoryChip
                      memory={memory()}
                      number={numbers().get(memory().id) ?? 0}
                      active={props.active === memory().id}
                      onActive={props.onActive}
                      onOpen={props.onOpen}
                    />
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
        <Show when={props.result && used().length === 0}>
          <p class="mt-auto pt-5 text-xs text-muted-foreground">
            {t(
              msg(
                "No saved memory fit this question, so both answers are general. Try one about your plans, people or habits."
              )
            )}
          </p>
        </Show>
      </Show>
    </article>
  )
}

function MemoryChip(props: {
  memory: AmnesiaMemory
  number: number
  active: boolean
  onActive: (id: string | null) => void
  onOpen: (id: string) => void
}) {
  const t = useT()
  const date = () => memoryDate(props.memory.timestamp)
  return (
    <button
      type="button"
      data-testid="amnesia-chip"
      data-memory-id={props.memory.id}
      aria-label={t(msg("Open memory: {{title}}"), {
        title: props.memory.title,
      })}
      onMouseEnter={() => props.onActive(props.memory.id)}
      onMouseLeave={() => props.onActive(null)}
      onFocus={() => props.onActive(props.memory.id)}
      onBlur={() => props.onActive(null)}
      onClick={() => props.onOpen(props.memory.id)}
      class={cn(
        `flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-3 text-left text-[13px] transition-colors duration-200 ${focus}`,
        props.active
          ? "border-foreground/40 bg-foreground/[0.08] text-foreground"
          : "border-border text-foreground/85 hover:bg-muted"
      )}
    >
      <span class="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground/10 px-1 text-[10px] font-bold">
        {props.number}
      </span>
      <span class="shrink-0 text-muted-foreground">
        <SourceGlyph kind={sourceKind(props.memory.source)} />
      </span>
      <span class="min-w-0 flex-1 truncate">{props.memory.title}</span>
      <Show when={date()}>
        <span class="shrink-0 text-xs text-muted-foreground">{date()}</span>
      </Show>
    </button>
  )
}
