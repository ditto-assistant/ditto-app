import { removesListItem } from "@/lib/doubleClick"
import { type Component, For, Show } from "solid-js"
import type { InputParam, NodeControl } from "@/api/recipes"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { inputLabel } from "./workflowInputs"
import { cardBox, DeleteAction, helperText, itemTitle } from "./WorkflowActions"

/** How a question is answered, in a few plain words. */
function answerWords(q: InputParam): string {
  switch (q.kind) {
    case "select":
    case "radio":
    case "combobox":
      return msg("pick one")
    case "multiselect":
      return msg("pick any")
    case "boolean":
      return msg("yes or no")
    case "date":
      return msg("a date")
    case "number":
      return msg("a number")
    case "textarea":
      return msg("a few sentences")
    default:
      return msg("a short answer")
  }
}

/**
 * A step where the workflow stops and asks the person something, as the
 * editor shows it: what will be asked, in order, and how each is answered.
 * The questions are part of the template or plan the workflow came from; here
 * they can be read, and the step removed, but not rewritten.
 */
export const QuestionStepCard: Component<{
  number: number
  title: string
  titleId: string
  control: NodeControl | null
  // The step shows the result so far above its questions.
  showsResult: boolean
  // The id of the Remove button, so focus can come back to it.
  removeId?: string
  onRemove?: (event: MouseEvent) => void
}> = (props) => {
  const t = useT()
  const questions = () => props.control?.questions ?? []
  return (
    <section
      aria-labelledby={props.titleId}
      data-step-card={props.number}
      data-step-question
      class={cardBox}
    >
      <div class="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h5
          id={props.titleId}
          class={cn("flex min-w-0 flex-1 items-baseline gap-2", itemTitle)}
        >
          <span
            class="shrink-0 tabular-nums text-muted-foreground"
            aria-hidden="true"
          >
            {props.number}
          </span>
          <span class="min-w-0 break-words">{props.title}</span>
        </h5>
        <Show when={props.onRemove}>
          {(remove) => (
            <DeleteAction
              ref={removesListItem}
              id={props.removeId}
              aria-label={t(msg("Remove step {{n}}"), { n: props.number })}
              title={t(msg("Remove step"))}
              onClick={(event) => remove()(event)}
            />
          )}
        </Show>
      </div>
      <p class={helperText}>
        <Show
          when={props.showsResult}
          fallback={
            <T>
              The workflow stops here and asks you. It continues when you
              answer.
            </T>
          }
        >
          <T>
            The workflow stops here, shows you the result so far and asks you.
            It continues when you answer.
          </T>
        </Show>
      </p>
      <Show when={props.control?.prompt}>
        <p class="mt-2 text-sm text-foreground">{props.control?.prompt}</p>
      </Show>
      <ul class="mt-2 flex flex-col gap-1 text-sm" role="list">
        <For each={questions()}>
          {(q) => (
            <li class="break-words">
              <span class="text-foreground">{inputLabel(q)}</span>{" "}
              <span class="text-muted-foreground">
                ({t(answerWords(q))}
                <Show when={(q.options?.length ?? 0) > 0}>
                  {": "}
                  {(q.options ?? []).map((o) => o.label || o.value).join(", ")}
                </Show>
                )
              </span>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
