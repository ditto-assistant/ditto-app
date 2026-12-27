import { useWaiting } from "@/components/pixel3d/waiting"
import {
  Check,
  CircleSlash,
  MessageCircleQuestion,
  PenLine,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { msg, T, useT, Var } from "@/i18n"
import {
  type AskUserAnswer,
  type AskUserQuestion,
  type AskUserQuestionExchange,
  hasAnswerContent,
  parseAskUserQuestionExchange,
} from "@/lib/askUserQuestion"
import { cn } from "@/lib/utils"

/**
 * A Claude Code `AskUserQuestion` exchange, rendered as the question-and-answer
 * it was: what you were asked, what you picked, and anything you typed —
 * instead of a JSON argument dump beside a sentence of answer prose.
 */
export function AskUserQuestionCard(props: {
  exchange: AskUserQuestionExchange
}) {
  useWaiting(() => props.exchange.status === "pending")
  const t = useT()
  const answered = () =>
    props.exchange.answers.filter((answer) => hasAnswerContent(answer)).length
  const summary = () => {
    const count = props.exchange.questions.length
    switch (props.exchange.status) {
      case "pending":
        return count === 1
          ? t(msg("Asked you a question"))
          : t(msg("Asked you {{count}} questions"), { count })
      case "interrupted":
        return t(msg("Question never reached you"))
      case "dismissed":
        return count === 1
          ? t(msg("You dismissed this question"))
          : t(msg("You dismissed these questions"))
      default:
        return answered() === 1
          ? t(msg("You answered 1 question"))
          : t(msg("You answered {{count}} questions"), { count: answered() })
    }
  }
  return (
    <section
      class="overflow-hidden rounded-md border border-border bg-muted/20"
      aria-label="Question and answer"
      data-testid="ask-user-question"
    >
      <div class="flex min-h-11 items-center gap-3 px-3 py-2.5">
        <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <MessageCircleQuestion size={16} aria-hidden="true" />
        </span>
        <p class="min-w-0 flex-1 text-sm font-medium text-foreground">
          {summary()}
        </p>
      </div>
      <Show when={props.exchange.interruption}>
        {(interruption) => (
          <p class="border-t border-border px-3 py-2.5 text-xs leading-5 text-muted-foreground">
            {interruption()}
          </p>
        )}
      </Show>
      <ul class="divide-y divide-border border-t border-border">
        <For each={props.exchange.questions}>
          {(question, index) => (
            <QuestionRow
              question={question}
              answer={props.exchange.answers[index()]}
              pending={props.exchange.status === "pending"}
            />
          )}
        </For>
      </ul>
      <Show when={props.exchange.unmatched}>
        {(unmatched) => (
          <p class="border-t border-border px-3 py-2.5 text-xs leading-5 text-muted-foreground">
            {unmatched()}
          </p>
        )}
      </Show>
    </section>
  )
}

function QuestionRow(props: {
  question: AskUserQuestion
  answer: AskUserAnswer | null
  pending: boolean
}) {
  const answered = () => hasAnswerContent(props.answer)
  // The options matter most before an answer exists; afterwards the answer is
  // the point, so keep the full ballot one click away instead of in the way.
  const [showOptions, setShowOptions] = createSignal(false)
  const optionsOpen = () => showOptions() || !answered()
  const isSelected = (label: string) =>
    props.answer?.selected.includes(label) ?? false
  return (
    <li class="px-3 py-3">
      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Show when={props.question.header}>
          {(header) => (
            <span class="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {header()}
            </span>
          )}
        </Show>
        <Show when={props.question.multiSelect}>
          <span class="text-[11px] text-muted-foreground">
            <T>Multiple choice</T>
          </span>
        </Show>
      </div>
      <p class="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
        {props.question.question}
      </p>

      <Show
        when={answered()}
        fallback={
          <p class="mt-2 text-xs text-muted-foreground">
            <Show when={props.pending} fallback={<T>No answer recorded</T>}>
              <T>Waiting for your answer</T>
            </Show>
          </p>
        }
      >
        <div class="mt-2 space-y-1.5" data-testid="ask-user-answer">
          <Show when={props.answer?.dismissed}>
            <p class="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CircleSlash size={14} class="shrink-0" aria-hidden="true" />
              <T>You dismissed this without answering</T>
            </p>
          </Show>
          <For each={props.answer?.selected}>
            {(label) => (
              <p class="flex items-start gap-1.5 text-sm font-medium text-foreground">
                <Check
                  size={14}
                  class="mt-1 shrink-0 text-green-600 dark:text-green-400"
                  aria-hidden="true"
                />
                <span class="min-w-0">{label}</span>
              </p>
            )}
          </For>
          <Show when={props.answer?.custom || props.answer?.notes}>
            {(typed) => (
              <div class="flex items-start gap-1.5">
                <PenLine
                  size={14}
                  class="mt-1 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <p class="min-w-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {typed()}
                </p>
              </div>
            )}
          </Show>
          <Show when={props.answer?.preview}>
            {(preview) => (
              <pre class="mt-1 max-h-60 overflow-auto whitespace-pre-wrap wrap-break-word rounded bg-muted/60 p-2 text-xs leading-relaxed text-muted-foreground">
                {preview()}
              </pre>
            )}
          </Show>
        </div>
      </Show>

      <Show when={props.question.options.length > 0}>
        <Show when={answered()}>
          <button
            type="button"
            class="mt-2 min-h-8 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
            aria-expanded={optionsOpen() ? "true" : "false"}
            onClick={() => setShowOptions(!showOptions())}
          >
            <Show
              when={optionsOpen()}
              fallback={
                <T>
                  Show the <Var>{props.question.options.length}</Var> options
                  offered
                </T>
              }
            >
              <T>Hide the options offered</T>
            </Show>
          </button>
        </Show>
        <Show when={optionsOpen()}>
          <ul class="mt-2 space-y-1.5" data-testid="ask-user-options">
            <For each={props.question.options}>
              {(option) => (
                <li
                  class={cn(
                    "rounded border px-2 py-1.5",
                    isSelected(option.label)
                      ? "border-green-600/40 bg-green-600/5 dark:border-green-400/40"
                      : "border-border/60"
                  )}
                >
                  <p
                    class={cn(
                      "flex items-start gap-1.5 text-xs",
                      isSelected(option.label)
                        ? "font-medium text-foreground"
                        : "text-muted-foreground"
                    )}
                  >
                    <Show when={isSelected(option.label)}>
                      <Check
                        size={12}
                        class="mt-0.5 shrink-0 text-green-600 dark:text-green-400"
                        aria-hidden="true"
                      />
                    </Show>
                    <span class="min-w-0">{option.label}</span>
                  </p>
                  <Show when={option.description}>
                    {(description) => (
                      <p class="mt-0.5 text-xs leading-5 text-muted-foreground/80">
                        {description()}
                      </p>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </li>
  )
}

/** Builds the card straight from a tool call and its recorded result. */
export function AskUserQuestionToolCard(props: {
  args: unknown
  result?: unknown
}) {
  const exchange = () => parseAskUserQuestionExchange(props.args, props.result)
  return (
    <Show when={exchange()}>
      {(value) => <AskUserQuestionCard exchange={value()} />}
    </Show>
  )
}
