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
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { requestGenUIResponse } from "@/lib/genUIEvents"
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

const GenUISectionView: Component<{
  section: GenUISection
  onItemActivate?: (itemId: string) => void
}> = (props) => (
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
          {(item) => {
            const body = (
              <>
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
              </>
            )
            // A real <button> rather than a div with a handler, so the row
            // keeps keyboard activation and its accessible role.
            return (
              <Show
                when={props.onItemActivate}
                fallback={
                  <div class="v2-gen-ui-item" data-status={item.status}>
                    {body}
                  </div>
                }
              >
                {(activate) => (
                  <button
                    type="button"
                    class="v2-gen-ui-item is-activatable"
                    data-status={item.status}
                    onClick={() => activate()(item.id)}
                  >
                    {body}
                  </button>
                )}
              </Show>
            )
          }}
        </For>
      </div>
    </Show>
  </section>
)

export const GenUICard: Component<{
  value: GenUICardValue
  showHeader?: boolean
  conversationThreadID?: string
  onItemActivate?: (itemId: string) => void
  onSubmitted?: (result: {
    receipt: ComposeSubmitReceipt
    actionId: string
    label: string
  }) => void
}> = (props) => {
  const [reply, setReply] = createSignal("")
  const [sendingReply, setSendingReply] = createSignal(false)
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
      a2uiAction: buildA2UIClientAction(props.value, action),
      ...(props.conversationThreadID
        ? { sessionId: props.conversationThreadID }
        : {}),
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

  // Cards frequently ask an open question ("which of these?", "what should I
  // call it?") that no preset action answers. Without a way to type, the card
  // is a dead end: the user can read the question and do nothing about it.
  // The reply rides the same respond path as an action button, using a
  // synthetic action so the backend sees the familiar envelope.
  const sendReply = async () => {
    const text = reply().trim()
    if (!text || sendingReply()) return
    setSendingReply(true)
    setError("")
    const syntheticAction = {
      id: "free_text_reply",
      label: "Reply",
      kind: "respond" as const,
      response: text,
      style: "primary" as const,
    }
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: syntheticAction.id,
      response: text,
      a2uiAction: buildA2UIClientAction(props.value, syntheticAction),
      ...(props.conversationThreadID
        ? { sessionId: props.conversationThreadID }
        : {}),
    })
    setSendingReply(false)
    if (
      receipt.status === "started" ||
      receipt.status === "queued" ||
      receipt.status === "completed"
    ) {
      setReply("")
      props.onSubmitted?.({
        receipt,
        actionId: syntheticAction.id,
        label: syntheticAction.label,
      })
      return
    }
    setError(receipt.reason ?? "Ditto could not send that reply.")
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
              {(section) => (
                <GenUISectionView
                  section={section}
                  onItemActivate={props.onItemActivate}
                />
              )}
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
      <Show when={!isResolved()}>
        <form
          class="v2-gen-ui-reply"
          onSubmit={(event) => {
            event.preventDefault()
            void sendReply()
          }}
        >
          <label class="sr-only" for={`gen-ui-reply-${props.value.uiId}`}>
            Reply to {props.value.title}
          </label>
          <textarea
            id={`gen-ui-reply-${props.value.uiId}`}
            class="v2-gen-ui-reply-input"
            rows="1"
            value={reply()}
            placeholder="Type your answer…"
            disabled={sendingReply()}
            onInput={(event) => setReply(event.currentTarget.value)}
            onKeyDown={(event) => {
              // Enter sends, Shift+Enter breaks the line — same contract as
              // the main composer, so the muscle memory carries over.
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.isComposing
              ) {
                return
              }
              event.preventDefault()
              void sendReply()
            }}
          />
          <button
            type="submit"
            class="v2-gen-ui-reply-send"
            disabled={!reply().trim() || sendingReply()}
            aria-label="Send reply"
          >
            <Show when={sendingReply()} fallback={<ArrowRight />}>
              <Loader2 />
            </Show>
          </button>
        </form>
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
