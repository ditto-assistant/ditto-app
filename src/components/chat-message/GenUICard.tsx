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
import { toast } from "sonner-solid"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { requestGenUIResponse } from "@/lib/genUIEvents"
import { findAction, runAction } from "@/a2ui/actions/registry"
import { useActionHost } from "./useActionHost"
import {
  buildA2UIClientAction,
  type GenUICardValue,
  type GenUIItem,
  type GenUISection,
} from "./genUIProtocol"
import { GenUISettingControl } from "./GenUISettingControl"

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
  // `invoke` actions (a2ui/actions/registry) run client-side — approve/cancel
  // a task, open a file, connect GitHub — rather than sending a chat message.
  // A client-side card-generation layer (a2ui/providers/*) builds cards that
  // use this verb, so it must be handled here too, not only in the deck.
  const actionHost = useActionHost()

  const invoke = async (action: GenUICardValue["actions"][number]) => {
    if (action.kind !== "invoke" || activeAction()) return
    setActiveAction(action.id)
    setError("")
    const outcome = await runAction(actionHost, action.action, action.args)
    setActiveAction()
    if (outcome.status === "ran") {
      setCompletedAction(action.id)
      return
    }
    if (outcome.status === "needs-confirmation") {
      // A card row is not a confirmation dialog. Deferring here matches the
      // deck's behaviour: the action stays a deliberate, out-of-band step
      // rather than something a click alone can commit to.
      toast.info(
        `${findAction(action.action)?.label ?? "That"} can't be undone from here — confirm it in Tasks.`
      )
      return
    }
    setError("Ditto could not do that from here.")
  }

  const respond = async (action: GenUICardValue["actions"][number]) => {
    if (action.kind !== "respond") return invoke(action)
    if (activeAction()) return
    setActiveAction(action.id)
    setError("")
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: action.id,
      response: action.response,
      a2uiAction: buildA2UIClientAction(props.value, action),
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

      <Show
        when={props.value.settingControl}
        fallback={
          <div class="v2-gen-ui-sections">
            <For each={props.value.sections}>
              {(section) => <GenUISectionView section={section} />}
            </For>
          </div>
        }
      >
        {(control) => <GenUISettingControl control={control()} />}
      </Show>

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

export { GenUICardSchema, GenUICardTransportSchema } from "./genUIProtocol"
export type { GenUICardValue } from "./genUIProtocol"
