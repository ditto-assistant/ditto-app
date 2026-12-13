import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
  untrack,
} from "solid-js"
import { CirclePause } from "lucide-solid"
import type { AskForm, InputParam } from "@/api/recipes"
import { GenUIField } from "@/components/chat-message/GenUIFields"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  emptyTypedDraft,
  toGenUIInput,
  typedAnswer,
  type TypedDraft,
  typedDraftFrom,
  typedProblem,
  withFieldKind,
} from "./typedInputs"
import {
  ActionRow,
  cardTitle,
  helperText,
  PrimaryAction,
} from "./WorkflowActions"

/** How much of an earlier step's result is shown beside a question. */
const SHOWN_ITEMS = 12
const SHOWN_CHARS = 1200

/**
 * An earlier step's result as lines a person can read: a list becomes one line
 * per item, text stays text, anything else is printed as it is. It is data
 * the workflow fetched, so it is shown as text and never rendered.
 */
export function shownLines(show: unknown): { lines: string[]; more: number } {
  const clip = (s: string) =>
    s.length > SHOWN_CHARS ? `${s.slice(0, SHOWN_CHARS)}…` : s
  const line = (v: unknown): string =>
    typeof v === "string" ? v : (JSON.stringify(v) ?? "")
  if (show === undefined || show === null || show === "")
    return { lines: [], more: 0 }
  if (Array.isArray(show))
    return {
      lines: show.slice(0, SHOWN_ITEMS).map((v) => clip(line(v))),
      more: Math.max(0, show.length - SHOWN_ITEMS),
    }
  if (typeof show === "string") return { lines: [clip(show)], more: 0 }
  return { lines: [clip(JSON.stringify(show, null, 2) ?? "")], more: 0 }
}

/**
 * The question a run is stopped on: its text, what an earlier step found, and
 * one form field per question. Sending the answer resumes the run. A question
 * with a usual value starts on it, so answering as usual is one click.
 */
export const RunQuestionForm: Component<{
  form: AskForm
  pending: boolean
  onAnswer: (answers: Record<string, unknown>) => void | Promise<unknown>
  // Inside something that already says the run is waiting (the run's line in
  // a chat card): just the question, with no box or heading of its own.
  embedded?: boolean
  /** Use the notification drawer's presentation only for its embedded form. */
  notification?: boolean
}> = (props) => {
  const t = useT()
  // A run can appear in chat and in the drawer at the same time. Isolate
  // labels and input IDs while keeping the server's field names unchanged.
  const formId = createUniqueId()
  const heading = `run-question-heading-${formId}`
  const questions = createMemo(() => props.form.questions.map(withFieldKind))
  const [drafts, setDrafts] = createSignal<Record<string, TypedDraft>>(
    Object.fromEntries(
      untrack(questions).map((q) => [q.name, typedDraftFrom(q, q.default)])
    )
  )
  const draftFor = (q: InputParam): TypedDraft =>
    drafts()[q.name] ?? emptyTypedDraft
  // Merge from the updater's draft: Solid 2 defers writes, so two patches in
  // one tick (choice + other text) would otherwise both start from the old read.
  const setDraft = (q: InputParam, patch: Partial<TypedDraft>) =>
    setDrafts((d) => ({
      ...d,
      [q.name]: { ...(d[q.name] ?? emptyTypedDraft), ...patch },
    }))
  // A question with a usual value can be left blank: the usual value is used.
  const needed = (q: InputParam) =>
    q.required && (q.default === undefined || q.default === null)
  const errorFor = (q: InputParam): string | undefined => {
    switch (typedProblem(q, draftFor(q), needed(q))) {
      case "otherEmpty":
        return t(msg("Say what the other answer is, or pick a listed one."))
      case "tooLow":
        return t(msg("Use {{min}} or more."), { min: q.min ?? 0 })
      case "tooHigh":
        return t(msg("Use {{max}} or less."), { max: q.max ?? 0 })
      default:
        return undefined
    }
  }
  const blocked = createMemo(() =>
    questions().some(
      (q) => typedProblem(q, draftFor(q), needed(q)) !== undefined
    )
  )
  const shown = createMemo(() => shownLines(props.form.show))

  // Two taps can arrive before Solid commits the mutation's pending state.
  let sending = false
  const send = async () => {
    if (blocked() || props.pending || sending) return
    const answers: Record<string, unknown> = {}
    for (const q of questions()) {
      const v = typedAnswer(q, draftFor(q))
      if (v !== undefined) answers[q.name] = v
    }
    sending = true
    try {
      await props.onAnswer(answers)
    } catch {
      // useAnswerRecipeRun reports the error and refreshes the step. Keep
      // the same form and draft if the server is still asking.
    } finally {
      sending = false
    }
  }

  return (
    <section
      aria-labelledby={props.embedded ? undefined : heading}
      aria-label={
        props.embedded ? t(msg("The workflow's question")) : undefined
      }
      data-run-question
      class={
        props.notification
          ? "notification-question mt-2 min-w-0 w-full text-[var(--app-ink)]"
          : props.embedded
            ? "mt-2"
            : "rounded-xl border border-[color-mix(in_oklch,var(--status-warning)_45%,transparent)] bg-[color-mix(in_oklch,var(--status-warning)_10%,transparent)] p-4"
      }
    >
      <Show when={!props.embedded}>
        <h3 id={heading} class={cn("flex items-center gap-2", cardTitle)}>
          <CirclePause size={18} class="text-[var(--status-warning)]" />
          <T>Waiting for your answer</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>This workflow is paused. It continues when you answer.</T>
        </p>
      </Show>
      <Show when={props.form.prompt}>
        <p
          class={[
            props.notification
              ? "text-sm text-[var(--app-ink)]"
              : "text-sm text-foreground",
            { "mt-3": !props.embedded },
          ]}
        >
          {props.form.prompt}
        </p>
      </Show>
      <Show when={shown().lines.length > 0}>
        <ul
          class={
            props.notification
              ? "mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto text-sm text-[var(--app-muted)]"
              : "mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-background p-3 text-sm"
          }
          aria-label={t(msg("What the workflow found"))}
        >
          <For each={shown().lines}>
            {(line) => (
              <li
                class={
                  props.notification
                    ? "whitespace-pre-wrap break-words"
                    : "whitespace-pre-wrap break-words text-foreground"
                }
              >
                {line}
              </li>
            )}
          </For>
          <Show when={shown().more > 0}>
            <li
              class={
                props.notification
                  ? "text-sm text-[var(--app-muted)]"
                  : helperText
              }
            >
              {t(msg("and {{n}} more"), { n: shown().more })}
            </li>
          </Show>
        </ul>
      </Show>
      <div class="mt-3 flex flex-col gap-3 max-md:[&_.gen-ui-chip]:min-h-11!">
        <For each={questions()}>
          {(q) => (
            <GenUIField
              input={{
                ...toGenUIInput(q, { required: needed(q) }),
                id: `${formId}-${q.name}`,
              }}
              values={draftFor(q).values}
              otherText={draftFor(q).otherText}
              error={errorFor(q)}
              disabled={props.pending}
              onChange={(values) => setDraft(q, { values })}
              onOtherChange={(otherText) => setDraft(q, { otherText })}
            />
          )}
        </For>
      </div>
      <Show
        when={props.notification}
        fallback={
          <ActionRow class="mt-3">
            <PrimaryAction
              onClick={send}
              disabled={props.pending || blocked()}
              aria-busy={props.pending ? "true" : "false"}
            >
              {props.pending ? <T>Sending…</T> : <T>Send answer</T>}
            </PrimaryAction>
          </ActionRow>
        }
      >
        <div class="mt-3 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            class="notification-action is-primary"
            onClick={send}
            disabled={props.pending || blocked()}
            aria-busy={props.pending ? "true" : "false"}
          >
            <span class="notification-action-label">
              <span class="is-reserved" aria-hidden="true">
                <T>Send answer</T>
              </span>
              <span class="is-reserved" aria-hidden="true">
                <T>Sending…</T>
              </span>
              <span class="is-current">
                {props.pending ? <T>Sending…</T> : <T>Send answer</T>}
              </span>
            </span>
          </button>
        </div>
      </Show>
    </section>
  )
}
