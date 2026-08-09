import {
  ArrowRight,
  Check,
  Clock,
  Info,
  Loader2,
} from "@/components/v2/V2AppIcons"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { z } from "zod"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { requestGenUIResponse } from "@/lib/genUIEvents"

const GenUIItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  value: z.string(),
  description: z.string(),
  status: z.enum([
    "pending",
    "ready",
    "working",
    "complete",
    "failed",
    "selected",
  ]),
})

const GenUISectionSchema = z.object({
  type: z.enum(["text", "facts", "checklist", "options", "progress"]),
  title: z.string(),
  body: z.string(),
  items: z.array(GenUIItemSchema).max(8),
})

const GenUIActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.literal("respond"),
  response: z.string().min(1),
  style: z.enum(["primary", "secondary", "destructive"]),
})

export const GenUICardSchema = z.object({
  kind: z.literal("gen_ui"),
  version: z.literal("1"),
  uiId: z.string().min(1),
  presentation: z.enum(["review", "choice", "status", "receipt"]),
  state: z.enum(["attention", "approval", "working", "complete", "failed"]),
  eyebrow: z.string(),
  title: z.string().min(1),
  summary: z.string(),
  sections: z.array(GenUISectionSchema).min(1).max(5),
  actions: z.array(GenUIActionSchema).max(3),
})

export type GenUICardValue = z.infer<typeof GenUICardSchema>
type GenUIItem = z.infer<typeof GenUIItemSchema>
type GenUISection = z.infer<typeof GenUISectionSchema>

const ItemMark: Component<{ item: GenUIItem }> = (props) => (
  <span
    class="v2-gen-ui-item-mark"
    data-status={props.item.status}
    aria-hidden="true"
  >
    <Switch fallback={<Info />}>
      <Match when={props.item.status === "complete"}>
        <Check />
      </Match>
      <Match when={props.item.status === "working"}>
        <Loader2 />
      </Match>
      <Match when={props.item.status === "pending"}>
        <Clock />
      </Match>
    </Switch>
  </span>
)

const GenUISectionView: Component<{ section: GenUISection }> = (props) => (
  <section class="v2-gen-ui-section" data-gen-ui-section={props.section.type}>
    <Show when={props.section.title}>
      <h4>{props.section.title}</h4>
    </Show>
    <Show when={props.section.body}>
      <p class="v2-gen-ui-section-body">{props.section.body}</p>
    </Show>
    <Show when={props.section.items.length > 0}>
      <div class="v2-gen-ui-items">
        <For each={props.section.items}>
          {(item) => (
            <div class="v2-gen-ui-item" data-status={item.status}>
              <ItemMark item={item} />
              <span class="v2-gen-ui-item-copy">
                <strong>{item.label}</strong>
                <Show when={item.description}>
                  <small>{item.description}</small>
                </Show>
              </span>
              <Show when={item.value}>
                <span class="v2-gen-ui-item-value">{item.value}</span>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Show>
  </section>
)

export const GenUICard: Component<{
  value: GenUICardValue
  showHeader?: boolean
  onSubmitted?: (result: {
    receipt: ComposeSubmitReceipt
    actionId: string
    label: string
  }) => void
}> = (props) => {
  const [activeAction, setActiveAction] = createSignal<string>()
  const [completedAction, setCompletedAction] = createSignal<string>()
  const [error, setError] = createSignal("")
  const isResolved = createMemo(() =>
    ["complete", "failed"].includes(props.value.state)
  )

  const respond = async (action: GenUICardValue["actions"][number]) => {
    if (activeAction()) return
    setActiveAction(action.id)
    setError("")
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: action.id,
      response: action.response,
    })
    setActiveAction()
    if (
      receipt.status === "started" ||
      receipt.status === "queued" ||
      receipt.status === "completed"
    ) {
      setCompletedAction(action.id)
      props.onSubmitted?.({
        receipt,
        actionId: action.id,
        label: action.label,
      })
      return
    }
    setError(receipt.reason ?? "Ditto could not send that response.")
  }

  return (
    <article
      class="v2-gen-ui-card"
      data-gen-ui-presentation={props.value.presentation}
      data-gen-ui-state={props.value.state}
      aria-labelledby={
        props.showHeader !== false
          ? `gen-ui-title-${props.value.uiId}`
          : undefined
      }
      aria-label={props.showHeader === false ? props.value.title : undefined}
    >
      <Show when={props.showHeader !== false}>
        <header class="v2-gen-ui-header">
          <div>
            <Show when={props.value.eyebrow}>
              <p class="v2-gen-ui-eyebrow">{props.value.eyebrow}</p>
            </Show>
            <h3 id={`gen-ui-title-${props.value.uiId}`}>{props.value.title}</h3>
          </div>
          <span class="v2-gen-ui-state" data-state={props.value.state}>
            {props.value.state}
          </span>
        </header>
      </Show>

      <Show when={props.value.summary}>
        <p class="v2-gen-ui-summary">{props.value.summary}</p>
      </Show>

      <div class="v2-gen-ui-sections">
        <For each={props.value.sections}>
          {(section) => <GenUISectionView section={section} />}
        </For>
      </div>

      <Show when={!isResolved() && props.value.actions.length > 0}>
        <footer class="v2-gen-ui-actions">
          <For each={props.value.actions}>
            {(action) => (
              <button
                type="button"
                class="v2-gen-ui-action"
                data-style={action.style}
                disabled={Boolean(activeAction()) || Boolean(completedAction())}
                onClick={() => void respond(action)}
              >
                <span>
                  {completedAction() === action.id ? "Sent" : action.label}
                </span>
                <Show
                  when={activeAction() === action.id}
                  fallback={<ArrowRight aria-hidden="true" />}
                >
                  <Loader2 aria-hidden="true" />
                </Show>
              </button>
            )}
          </For>
        </footer>
      </Show>
      <Show when={error()}>
        <p class="v2-gen-ui-error" role="alert">
          {error()}
        </p>
      </Show>
    </article>
  )
}
