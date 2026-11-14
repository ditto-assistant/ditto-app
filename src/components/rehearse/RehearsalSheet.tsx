/**
 * Rehearsal Room: test a draft on a model of the person before sending it.
 *
 * Opened from the connector composer (contact fixed to that chat, draft
 * prefilled) or from the Home card (pick anyone). It never sends anything:
 * "Use this draft" only hands the rewrite back to the composer it came from.
 * Every predicted line shows the dated history it rests on, and the Backtest
 * tab replays a past exchange blind so the user can judge how good the model
 * is before trusting it.
 */
import { useMutation } from "@tanstack/solid-query"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FlaskConical,
  Loader2,
  MessageCircleQuestion,
  Play,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
} from "@/components/shell/AppIcons"
import {
  REHEARSAL_CONTACTS_URL,
  type RehearsalBacktest,
  type RehearsalBasis,
  type RehearsalContact,
  RehearsalContactsSchema,
  type RehearsalEvidence,
  type RehearsalPoint,
  type RehearsalPrediction,
  type RehearsalResult,
  type RehearsalTemperature,
  rehearseBacktest,
  rehearseDraft,
} from "@/api/rehearse"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"

export type RehearsalContactRef = Pick<
  RehearsalContact,
  "sessionId" | "name" | "provider"
>

export interface RehearsalSheetProps {
  open: boolean
  onClose: () => void
  /** Fixed contact (from a chat). Absent: the sheet offers a picker. */
  contact?: RehearsalContactRef
  draft?: string
  /** Hands the rewrite back to the composer that opened the sheet. */
  onUseDraft?: (text: string) => void
  /** Opened from inside the chat itself: no "Open chat" link. */
  inChat?: boolean
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const quietButton = `inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 ${focus}`

/** Temperature reads left to right, warm to tense. Never colour alone. */
const TEMPERATURES: RehearsalTemperature[] = [
  "warm",
  "neutral",
  "cool",
  "tense",
]
const temperatureColor: Record<RehearsalTemperature, string> = {
  warm: "var(--app-positive)",
  neutral: "var(--muted-foreground)",
  cool: "var(--chart-2, var(--muted-foreground))",
  tense: "var(--app-danger, var(--destructive))",
}

const shortDate = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  })
}

/** Codes the sheet explains inline rather than as a generic failure. */
type InlineProblem = { title: string; detail: string }

export default function RehearsalSheet(props: RehearsalSheetProps) {
  const t = useT()
  const kgID = useActiveGraphKgID()
  const surfaces = useSurfaceCoordinator()

  const [mode, setMode] = createSignal<"rehearse" | "backtest">("rehearse")
  const [picked, setPicked] = createSignal<RehearsalContactRef | undefined>(
    props.contact
  )
  const [draft, setDraft] = createSignal(props.draft ?? "")
  const [result, setResult] = createSignal<RehearsalResult>()
  const [backtest, setBacktest] = createSignal<RehearsalBacktest>()
  const [skip, setSkip] = createSignal(0)
  const [problem, setProblem] = createSignal<InlineProblem>()
  const [grades, setGrades] = createSignal<Record<string, "close" | "off">>({})
  const [copied, setCopied] = createSignal(false)

  const contacts = useDittoQuery({
    queryKey: ["rehearse-contacts"],
    url: REHEARSAL_CONTACTS_URL,
    schema: RehearsalContactsSchema,
    enabled: () => props.open && !props.contact,
    staleTime: 60_000,
    retry: 1,
  })
  const contactList = () => queryData(contacts)?.contacts ?? []

  const explain = (error: unknown): InlineProblem => {
    const ue = toUserFacingError(error, t, {
      operation: t(msg("Couldn't finish the rehearsal")),
    })
    switch (ue.code) {
      case "rehearse_memory_off":
        return {
          title: t(msg("Memory saving is off for this chat")),
          detail: t(
            msg(
              "Ditto doesn't read chats you keep out of memory. Turn saving on in the chat's details to rehearse with this person."
            )
          ),
        }
      case "rehearse_not_enough_history":
        return {
          title: t(msg("Not enough history yet")),
          detail: t(
            msg(
              "Ditto needs a few more of their messages before it can predict how they'll react."
            )
          ),
        }
      case "rehearse_no_backtest":
        return {
          title: t(msg("Nothing to backtest yet")),
          detail: t(
            msg(
              "A backtest needs an earlier message of yours that this person answered."
            )
          ),
        }
      default:
        return { title: ue.title, detail: ue.message }
    }
  }

  const run = useMutation(() => ({
    mutationFn: async (vars: { sessionId: string; draft: string }) => {
      const res = await rehearseDraft(vars, kgID())
      if (res.err) throw res.err
      return res.ok
    },
  }))
  const runBacktest = useMutation(() => ({
    mutationFn: async (vars: { sessionId: string; skip: number }) => {
      const res = await rehearseBacktest(vars)
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const canRehearse = () =>
    !!picked() && draft().trim().length > 0 && !run.isPending

  const rehearse = async () => {
    const contact = picked()
    if (!contact || !draft().trim()) return
    setProblem(undefined)
    try {
      setResult(
        await run.mutate({ sessionId: contact.sessionId, draft: draft() })
      )
    } catch (error) {
      setResult(undefined)
      setProblem(explain(error))
    }
  }

  const loadBacktest = async (nextSkip: number) => {
    const contact = picked()
    if (!contact) return
    setProblem(undefined)
    setSkip(nextSkip)
    try {
      setBacktest(
        await runBacktest.mutate({
          sessionId: contact.sessionId,
          skip: nextSkip,
        })
      )
    } catch (error) {
      setBacktest(undefined)
      setProblem(explain(error))
    }
  }

  const chooseMode = (next: "rehearse" | "backtest") => {
    setMode(next)
    setProblem(undefined)
    if (next === "backtest" && !backtest() && picked()) void loadBacktest(0)
  }

  const chooseContact = (contact: RehearsalContact) => {
    if (!contact.memorySaving) {
      setProblem(explain({ code: "rehearse_memory_off" }))
      return
    }
    setPicked(contact)
    setResult(undefined)
    setBacktest(undefined)
    setGrades({})
    setProblem(undefined)
    if (mode() === "backtest") void loadBacktest(0)
  }

  const name = () => picked()?.name ?? t(msg("them"))

  const openChat = () => {
    const contact = picked()
    if (!contact) return
    props.onClose()
    surfaces.openThread(contact.sessionId)
  }

  const useRewrite = async (text: string) => {
    if (props.onUseDraft) {
      props.onUseDraft(text)
      toast(t(msg("Rewrite placed in your composer. Nothing was sent.")))
      props.onClose()
      return
    }
    if (await copyTextToClipboard(text)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }
  }

  const gradeTally = createMemo(() => {
    const values = Object.values(grades())
    return {
      total: values.length,
      close: values.filter((g) => g === "close").length,
    }
  })

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        class="max-h-[92vh] gap-0 overflow-y-auto p-0 sm:max-w-2xl"
        data-testid="rehearsal-sheet"
      >
        <header class="sticky top-0 z-10 border-b border-border/70 bg-background/95 px-5 pb-4 pt-5 backdrop-blur sm:px-6">
          <p class="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
            {t(msg("Rehearsal Room"))}
          </p>
          <DialogTitle class="mt-1 pr-10 text-xl font-semibold tracking-tight">
            <Show when={picked()} fallback={t(msg("Who are you writing to?"))}>
              {(contact) =>
                t(msg("How {{name}} might take it"), { name: contact().name })
              }
            </Show>
          </DialogTitle>
          <DialogDescription class="sr-only">
            {t(
              msg(
                "Predicts a reaction to your draft from your past messages with this person. Nothing is sent."
              )
            )}
          </DialogDescription>
          <PredictionLabel />
          <div
            class="mt-4 inline-flex rounded-full border border-border/70 bg-muted/40 p-1"
            role="tablist"
            aria-label={t(msg("Rehearsal mode"))}
          >
            <ModeTab
              active={mode() === "rehearse"}
              onSelect={() => chooseMode("rehearse")}
              testId="rehearsal-mode-rehearse"
            >
              <Play size={14} aria-hidden="true" />
              {t(msg("Rehearse"))}
            </ModeTab>
            <ModeTab
              active={mode() === "backtest"}
              onSelect={() => chooseMode("backtest")}
              testId="rehearsal-mode-backtest"
            >
              <Clock size={14} aria-hidden="true" />
              {t(msg("Backtest"))}
            </ModeTab>
          </div>
        </header>

        <div class="space-y-5 px-5 py-5 sm:px-6">
          <Show when={!props.contact}>
            <ContactPicker
              contacts={contactList()}
              loading={contacts.isPending}
              selected={picked()?.sessionId}
              onPick={chooseContact}
            />
          </Show>

          <Show when={mode() === "rehearse"}>
            <div>
              <label
                for="rehearsal-draft"
                class="text-sm font-medium text-foreground"
              >
                {t(msg("Your draft"))}
              </label>
              <textarea
                id="rehearsal-draft"
                class={cn(
                  "mt-2 min-h-28 w-full resize-y rounded-2xl border border-border bg-card/60 px-4 py-3 text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground",
                  focus
                )}
                placeholder={t(
                  msg("Paste or write the message you're about to send")
                )}
                value={draft()}
                maxlength={4000}
                onInput={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault()
                    void rehearse()
                  }
                }}
                data-testid="rehearsal-draft"
              />
              <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p class="text-xs text-muted-foreground">
                  {t(msg("Nothing is sent. Only you see this."))}
                </p>
                <button
                  type="button"
                  class={cn(
                    "inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity disabled:opacity-40",
                    focus
                  )}
                  disabled={!canRehearse()}
                  onClick={() => void rehearse()}
                  data-testid="rehearsal-run"
                >
                  <Show
                    when={run.isPending}
                    fallback={<Play size={16} aria-hidden="true" />}
                  >
                    <Loader2
                      size={16}
                      class="animate-spin"
                      aria-hidden="true"
                    />
                  </Show>
                  {run.isPending
                    ? t(msg("Reading your history"))
                    : result()
                      ? t(msg("Rehearse again"))
                      : t(msg("Rehearse"))}
                </button>
              </div>
            </div>
          </Show>

          <Show when={problem()}>
            {(p) => (
              <div
                class="rounded-2xl border border-border bg-muted/40 px-4 py-3"
                role="status"
                data-testid="rehearsal-problem"
              >
                <p class="text-sm font-medium">{p().title}</p>
                <p class="mt-1 text-sm text-muted-foreground">{p().detail}</p>
              </div>
            )}
          </Show>

          <Show when={mode() === "rehearse" && result()}>
            {(r) => (
              <div
                class="animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none space-y-5"
                aria-live="polite"
                data-testid="rehearsal-result"
              >
                <PredictionView
                  prediction={r().prediction}
                  evidence={r().evidence}
                  name={name()}
                />
                <Show when={r().prediction.rewrite.text}>
                  <section
                    class="rounded-[22px] border border-border/70 bg-card/60 p-5"
                    aria-labelledby="rehearsal-rewrite-title"
                    data-testid="rehearsal-rewrite"
                  >
                    <h3
                      id="rehearsal-rewrite-title"
                      class="flex items-center gap-2 text-sm font-medium"
                    >
                      <Edit3 size={16} aria-hidden="true" />
                      {t(msg("Land it better"))}
                    </h3>
                    <p class="mt-3 whitespace-pre-wrap rounded-xl bg-muted/50 px-4 py-3 text-[15px] leading-relaxed">
                      {r().prediction.rewrite.text}
                    </p>
                    <Show when={r().prediction.rewrite.why}>
                      <p class="mt-2 text-sm text-muted-foreground">
                        {r().prediction.rewrite.why}
                      </p>
                    </Show>
                    <CiteChips
                      cites={r().prediction.rewrite.cites}
                      evidence={r().evidence}
                    />
                    <div class="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        class={cn(
                          "inline-flex min-h-10 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium hover:bg-muted",
                          focus
                        )}
                        onClick={() =>
                          void useRewrite(r().prediction.rewrite.text)
                        }
                        data-testid="rehearsal-use-rewrite"
                      >
                        <Show
                          when={props.onUseDraft}
                          fallback={
                            <Show
                              when={copied()}
                              fallback={<Copy size={15} aria-hidden="true" />}
                            >
                              <Check size={15} aria-hidden="true" />
                            </Show>
                          }
                        >
                          <ExternalLink size={15} aria-hidden="true" />
                        </Show>
                        {props.onUseDraft
                          ? t(msg("Use this draft"))
                          : copied()
                            ? t(msg("Copied"))
                            : t(msg("Copy draft"))}
                      </button>
                      <button
                        type="button"
                        class={quietButton}
                        onClick={() => setDraft(r().prediction.rewrite.text)}
                      >
                        <RotateCcw size={15} aria-hidden="true" />
                        {t(msg("Rehearse the rewrite"))}
                      </button>
                    </div>
                  </section>
                </Show>
                <BasisLine
                  basis={r().basis}
                  onOpenChat={props.inChat ? undefined : openChat}
                />
              </div>
            )}
          </Show>

          <Show when={mode() === "backtest"}>
            <Show
              when={backtest()}
              fallback={
                <Show when={!problem()}>
                  <BacktestIntro
                    name={picked()?.name}
                    loading={runBacktest.isPending}
                  />
                </Show>
              }
            >
              {(b) => (
                <div
                  class="animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none space-y-4"
                  aria-live="polite"
                  data-testid="rehearsal-backtest"
                >
                  <p class="text-sm text-muted-foreground">
                    {t(
                      msg(
                        "Ditto took a message you sent {{name}}, read only what came before it, and predicted the reply. Here is what they said."
                      ),
                      { name: b().contact.name }
                    )}
                  </p>
                  <article class="rounded-2xl border border-border/70 px-4 py-3">
                    <p class="text-xs text-muted-foreground">
                      {t(msg("You sent · {{date}}"), {
                        date: shortDate(b().sentAt),
                      })}
                    </p>
                    <p class="mt-1 text-[15px] leading-relaxed">
                      {b().sent.text}
                    </p>
                  </article>
                  <div class="grid gap-3 min-[640px]:grid-cols-2">
                    <section
                      class="rounded-[22px] border border-dashed border-border bg-card/40 p-4"
                      aria-label={t(msg("Ditto predicted"))}
                    >
                      <p class="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                        {t(msg("Ditto predicted"))}
                      </p>
                      <TemperatureGauge
                        value={b().prediction.reaction.temperature}
                      />
                      <p class="mt-2 text-[15px] font-medium leading-snug">
                        {b().prediction.reaction.text}
                      </p>
                      <ul class="mt-3 space-y-1.5 text-sm text-muted-foreground">
                        <For each={b().prediction.followUps}>
                          {(f) => (
                            <li class="flex gap-2">
                              <MessageCircleQuestion
                                size={14}
                                class="mt-0.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{f.text}</span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </section>
                    <section
                      class="rounded-[22px] border border-border/70 bg-card/70 p-4"
                      aria-label={t(msg("What they actually said"))}
                    >
                      <p class="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                        {t(msg("{{name}} actually replied"), {
                          name: b().contact.name,
                        })}
                      </p>
                      <div class="mt-3 space-y-2">
                        <For each={b().actual}>
                          {(m) => (
                            <p class="rounded-2xl rounded-tl-md bg-muted/60 px-3 py-2 text-[15px] leading-relaxed">
                              {m.text}
                            </p>
                          )}
                        </For>
                      </div>
                    </section>
                  </div>
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <div
                      class="flex items-center gap-1"
                      role="group"
                      aria-label={t(msg("How close was the prediction?"))}
                    >
                      <span class="mr-1 text-sm text-muted-foreground">
                        {t(msg("Close?"))}
                      </span>
                      <GradeButton
                        active={grades()[b().sent.id] === "close"}
                        label={t(msg("Close"))}
                        onSelect={() =>
                          setGrades((g) => ({ ...g, [b().sent.id]: "close" }))
                        }
                      >
                        <ThumbsUp size={15} aria-hidden="true" />
                      </GradeButton>
                      <GradeButton
                        active={grades()[b().sent.id] === "off"}
                        label={t(msg("Off"))}
                        onSelect={() =>
                          setGrades((g) => ({ ...g, [b().sent.id]: "off" }))
                        }
                      >
                        <ThumbsDown size={15} aria-hidden="true" />
                      </GradeButton>
                      <Show when={gradeTally().total > 0}>
                        <span
                          class="ml-2 text-xs tabular-nums text-muted-foreground"
                          data-testid="rehearsal-grade-tally"
                        >
                          {t(msg("{{close}} of {{total}} close"), {
                            close: gradeTally().close,
                            total: gradeTally().total,
                          })}
                        </span>
                      </Show>
                    </div>
                    <Show when={b().hasMore}>
                      <button
                        type="button"
                        class={quietButton}
                        disabled={runBacktest.isPending}
                        onClick={() => void loadBacktest(skip() + 1)}
                        data-testid="rehearsal-backtest-older"
                      >
                        <Show
                          when={runBacktest.isPending}
                          fallback={<Clock size={15} aria-hidden="true" />}
                        >
                          <Loader2
                            size={15}
                            class="animate-spin"
                            aria-hidden="true"
                          />
                        </Show>
                        {t(msg("Try an older exchange"))}
                      </button>
                    </Show>
                  </div>
                  <BasisLine basis={b().basis} backtest />
                </div>
              )}
            </Show>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PredictionLabel() {
  const t = useT()
  return (
    <p
      class="mt-3 inline-flex items-center gap-2 rounded-full border border-dashed border-foreground/40 px-3 py-1.5 text-sm font-medium text-foreground"
      data-testid="rehearsal-label"
    >
      <FlaskConical size={15} aria-hidden="true" />
      {t(msg("Prediction from your history, not their words"))}
    </p>
  )
}

function ModeTab(props: {
  active: boolean
  onSelect: () => void
  testId: string
  children: JSX.Element
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.active ? "true" : "false"}
      class={cn(
        "inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-sm transition-colors",
        props.active
          ? "bg-background font-medium text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground",
        focus
      )}
      onClick={() => props.onSelect()}
      data-testid={props.testId}
    >
      {props.children}
    </button>
  )
}

function GradeButton(props: {
  active: boolean
  label: string
  onSelect: () => void
  children: JSX.Element
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active ? "true" : "false"}
      aria-label={props.label}
      title={props.label}
      class={cn(
        "inline-grid size-10 place-items-center rounded-full border transition-colors",
        props.active
          ? "border-foreground bg-foreground text-background"
          : "border-border text-muted-foreground hover:bg-muted",
        focus
      )}
      onClick={() => props.onSelect()}
    >
      {props.children}
    </button>
  )
}

function ContactPicker(props: {
  contacts: RehearsalContact[]
  loading: boolean
  selected?: string
  onPick: (contact: RehearsalContact) => void
}) {
  const t = useT()
  return (
    <div>
      <p class="text-sm font-medium" id="rehearsal-contact-label">
        {t(msg("Person"))}
      </p>
      <Show
        when={props.contacts.length > 0}
        fallback={
          <p class="mt-2 text-sm text-muted-foreground">
            {props.loading
              ? t(msg("Loading your connected chats"))
              : t(
                  msg(
                    "Connect Telegram, Slack or another chat app to rehearse with the people you talk to there."
                  )
                )}
          </p>
        }
      >
        <div
          class="mt-2 flex flex-wrap gap-2"
          role="radiogroup"
          aria-labelledby="rehearsal-contact-label"
          data-testid="rehearsal-contacts"
        >
          <For each={props.contacts}>
            {(contact) => (
              <button
                type="button"
                role="radio"
                aria-checked={
                  props.selected === contact.sessionId ? "true" : "false"
                }
                class={cn(
                  "inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors",
                  props.selected === contact.sessionId
                    ? "border-foreground bg-foreground text-background"
                    : "border-border hover:bg-muted",
                  !contact.memorySaving && "text-muted-foreground",
                  focus
                )}
                title={
                  contact.memorySaving
                    ? undefined
                    : t(msg("Memory saving is off for this chat"))
                }
                onClick={() => props.onPick(contact)}
              >
                <span
                  class="grid size-6 place-items-center rounded-full bg-muted text-[11px] font-semibold text-foreground"
                  aria-hidden="true"
                >
                  {initials(contact.name)}
                </span>
                {contact.name}
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?"

function TemperatureGauge(props: { value: RehearsalTemperature }) {
  const t = useT()
  const label = (v: RehearsalTemperature) => {
    switch (v) {
      case "warm":
        return t(msg("Warm"))
      case "neutral":
        return t(msg("Neutral"))
      case "cool":
        return t(msg("Cool"))
      case "tense":
        return t(msg("Tense"))
    }
  }
  return (
    <div
      class="mt-2 flex items-center gap-3"
      data-testid="rehearsal-temperature"
      data-temperature={props.value}
    >
      <div class="flex gap-1" aria-hidden="true">
        <For each={TEMPERATURES}>
          {(v) => (
            <span
              class="h-1.5 w-7 rounded-full transition-[background-color,opacity] duration-500"
              style={{
                "background-color":
                  v === props.value
                    ? temperatureColor[v]
                    : "color-mix(in oklch, var(--border) 80%, transparent)",
              }}
            />
          )}
        </For>
      </div>
      <span
        class="inline-flex items-center gap-1.5 text-sm font-medium"
        style={{ color: temperatureColor[props.value] }}
      >
        <span
          class="size-2 rounded-full"
          style={{ "background-color": temperatureColor[props.value] }}
          aria-hidden="true"
        />
        {t(msg("Mood: {{mood}}"), { mood: label(props.value) })}
      </span>
    </div>
  )
}

function PredictionView(props: {
  prediction: RehearsalPrediction
  evidence: RehearsalEvidence[]
  name: string
}) {
  const t = useT()
  const confidence = () => {
    switch (props.prediction.confidence) {
      case "high":
        return t(msg("Strong pattern"))
      case "medium":
        return t(msg("Some pattern"))
      default:
        return t(msg("Weak pattern"))
    }
  }
  return (
    <>
      <section
        class="rounded-[22px] border border-border/70 bg-card/60 p-5"
        aria-labelledby="rehearsal-reaction-title"
        data-testid="rehearsal-reaction"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h3
            id="rehearsal-reaction-title"
            class="text-sm font-medium text-muted-foreground"
          >
            {t(msg("Likely first reaction"))}
          </h3>
          <span class="text-xs text-muted-foreground">{confidence()}</span>
        </div>
        <p class="mt-2 text-lg font-semibold leading-snug tracking-tight">
          {props.prediction.reaction.text}
        </p>
        <TemperatureGauge value={props.prediction.reaction.temperature} />
        <CiteChips
          cites={props.prediction.reaction.cites}
          evidence={props.evidence}
        />
      </section>

      <Show when={props.prediction.followUps.length > 0}>
        <section aria-labelledby="rehearsal-followups-title">
          <h3
            id="rehearsal-followups-title"
            class="flex items-center gap-2 text-sm font-medium"
          >
            <MessageCircleQuestion size={16} aria-hidden="true" />
            {t(msg("What {{name}} will probably ask next"), {
              name: props.name,
            })}
          </h3>
          <ol class="mt-2 space-y-2" data-testid="rehearsal-followups">
            <For each={props.prediction.followUps}>
              {(point, index) => (
                <PointRow
                  point={point}
                  evidence={props.evidence}
                  marker={String(index() + 1)}
                />
              )}
            </For>
          </ol>
        </section>
      </Show>

      <Show when={props.prediction.worries.length > 0}>
        <section aria-labelledby="rehearsal-worries-title">
          <h3
            id="rehearsal-worries-title"
            class="flex items-center gap-2 text-sm font-medium"
          >
            <AlertTriangle size={16} aria-hidden="true" />
            {t(msg("What would worry them"))}
          </h3>
          <ul class="mt-2 space-y-2" data-testid="rehearsal-worries">
            <For each={props.prediction.worries}>
              {(point) => (
                <PointRow point={point} evidence={props.evidence} marker="!" />
              )}
            </For>
          </ul>
        </section>
      </Show>
    </>
  )
}

function PointRow(props: {
  point: RehearsalPoint
  evidence: RehearsalEvidence[]
  marker: string
}) {
  return (
    <li class="rounded-2xl border border-border/60 px-4 py-3">
      <div class="flex gap-3">
        <span
          class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold tabular-nums"
          aria-hidden="true"
        >
          {props.marker}
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-[15px] leading-snug">{props.point.text}</p>
          <CiteChips cites={props.point.cites} evidence={props.evidence} />
        </div>
      </div>
    </li>
  )
}

/**
 * Dated chips for the evidence a line rests on. Tapping one opens the quoted
 * message or memory in place, so the user can check the pattern themselves.
 */
function CiteChips(props: { cites: string[]; evidence: RehearsalEvidence[] }) {
  const t = useT()
  const [open, setOpen] = createSignal<string>()
  const items = createMemo(() =>
    props.cites
      .map((id) => props.evidence.find((e) => e.id === id))
      .filter((e): e is RehearsalEvidence => !!e)
  )
  const openItem = () => items().find((e) => e.id === open())
  const panelID = `rehearsal-cite-${createUniqueId()}`
  return (
    <Show when={items().length > 0}>
      <div class="mt-3">
        <div
          class="flex flex-wrap items-center gap-1.5"
          aria-label={t(msg("Based on"))}
        >
          <span class="text-xs text-muted-foreground">
            {t(msg("Based on"))}
          </span>
          <For each={items()}>
            {(item) => (
              <button
                type="button"
                class={cn(
                  "inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-xs tabular-nums transition-colors",
                  open() === item.id
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                  focus
                )}
                aria-expanded={open() === item.id ? "true" : "false"}
                aria-controls={panelID}
                onClick={() =>
                  setOpen(open() === item.id ? undefined : item.id)
                }
                data-testid="rehearsal-cite"
              >
                {item.kind === "memory"
                  ? t(msg("Memory · {{date}}"), { date: shortDate(item.at) })
                  : shortDate(item.at)}
              </button>
            )}
          </For>
        </div>
        <Show when={openItem()}>
          {(item) => (
            <blockquote
              id={panelID}
              class="animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none mt-2 rounded-xl border-l-2 border-foreground/30 bg-muted/50 px-3 py-2"
              data-testid="rehearsal-cite-quote"
            >
              <p class="text-xs text-muted-foreground">
                {item().kind === "memory"
                  ? t(msg("From your memories · {{date}}"), {
                      date: shortDate(item().at),
                    })
                  : t(msg("{{author}} · {{date}}"), {
                      author: item().fromSelf
                        ? t(msg("You"))
                        : (item().author ?? t(msg("Them"))),
                      date: shortDate(item().at),
                    })}
              </p>
              <p class="mt-1 text-sm leading-relaxed">{item().text}</p>
            </blockquote>
          )}
        </Show>
      </div>
    </Show>
  )
}

function BasisLine(props: {
  basis: RehearsalBasis
  backtest?: boolean
  onOpenChat?: () => void
}) {
  const t = useT()
  return (
    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
      <p class="text-xs text-muted-foreground" data-testid="rehearsal-basis">
        {props.basis.since
          ? props.backtest
            ? t(
                msg(
                  "Read {{theirs}} of their messages from before that day, since {{since}}. No memories, so the real reply couldn't leak in."
                ),
                {
                  theirs: props.basis.theirMessages,
                  since: shortDate(props.basis.since),
                }
              )
            : t(
                msg(
                  "Read {{theirs}} of their messages since {{since}} and {{memories}} related memories. Nothing was sent."
                ),
                {
                  theirs: props.basis.theirMessages,
                  since: shortDate(props.basis.since),
                  memories: props.basis.memories,
                }
              )
          : t(msg("Nothing was sent."))}
      </p>
      <Show when={props.onOpenChat}>
        {(open) => (
          <button type="button" class={quietButton} onClick={() => open()()}>
            {t(msg("Open chat"))}
            <ExternalLink size={15} aria-hidden="true" />
          </button>
        )}
      </Show>
    </div>
  )
}

function BacktestIntro(props: { name?: string; loading: boolean }) {
  const t = useT()
  return (
    <div class="rounded-[22px] border border-dashed border-border px-5 py-6 text-center">
      <Clock
        size={22}
        class="mx-auto text-muted-foreground"
        aria-hidden="true"
      />
      <p class="mt-2 text-sm font-medium">
        {props.loading
          ? t(msg("Replaying a past exchange"))
          : props.name
            ? t(msg("Check Ditto against a real reply"))
            : t(msg("Pick a person to backtest"))}
      </p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
        {t(
          msg(
            "Ditto predicts a reply you already got, using only what came before it, then shows the real one next to it."
          )
        )}
      </p>
    </div>
  )
}
