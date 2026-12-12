import { type Component, createMemo, For, Show } from "solid-js"
import {
  AskFormSchema,
  type InputParam,
  type RecipeStepRun,
} from "@/api/recipes"
import { Check } from "@/components/shell/AppIcons"
import { msg, T, useT, type TranslateFn } from "@/i18n"
import { inputLabel } from "./workflowInputs"

function displayValue(q: InputParam, value: unknown, t: TranslateFn): string {
  if (typeof value === "boolean") return value ? t(msg("Yes")) : t(msg("No"))
  if (Array.isArray(value))
    return value
      .map((v) => displayValue(q, v, t))
      .filter(Boolean)
      .join(", ")
  if (typeof value === "number") return String(value)
  if (typeof value !== "string") return ""
  return q.options?.find((o) => o.value === value)?.label || value
}

/** Show only fields the stored form asked for, as text, from the saved answer. */
export const RunQuestionReceipt: Component<{
  step: RecipeStepRun
  automatic: boolean
}> = (props) => {
  const t = useT()
  const fields = createMemo(() => {
    const form = AskFormSchema.safeParse(props.step.input)
    const output = props.step.output
    if (!form.success || !output || typeof output !== "object") return []
    return form.data.questions.flatMap((q) => {
      const value = displayValue(
        q,
        (output as Record<string, unknown>)[q.name],
        t
      )
      return value ? [{ label: inputLabel(q), value }] : []
    })
  })
  return (
    <div
      data-workflow-answer={props.step.id}
      class="mt-2 min-w-0 rounded-md bg-background px-3 py-2 text-sm"
    >
      <p class="flex items-center gap-1.5 font-medium">
        <Check size={14} aria-hidden="true" class="shrink-0 text-primary" />
        <Show when={props.automatic} fallback={<T>Answer received</T>}>
          <T>Continued without your answer</T>
        </Show>
      </p>
      <dl class="mt-1 max-h-48 space-y-1 overflow-auto [overflow-wrap:anywhere]">
        <For each={fields()}>
          {(field) => (
            <div>
              <dt class="text-muted-foreground">{field.label}</dt>
              <dd class="whitespace-pre-wrap">{field.value}</dd>
            </div>
          )}
        </For>
      </dl>
    </div>
  )
}
