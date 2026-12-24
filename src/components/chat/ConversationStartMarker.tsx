import { CornerUpRight } from "lucide-solid"
import { type Component, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"

interface ConversationStartMarkerProps {
  /** When the conversation began: the timestamp of the pair it sits above. */
  at: Date
  /**
   * Move this conversation to a new chat. Omit where it cannot be moved and
   * the action is not shown.
   */
  onMove?: () => void
  /** The move is in flight: the action is disabled and says so. */
  moving?: boolean
  /** The action is unavailable for now (another conversation is being moved). */
  disabled?: boolean
  /**
   * The move was asked for while the reply is still being written and will
   * happen when it finishes. The action says so, and pressing it again keeps
   * the conversation here.
   */
  queued?: boolean
}

/** "Tue, Sep 30, 3:14 PM" in the reader's locale; "" for an unusable date. */
function formatConversationStart(at: Date): string {
  if (Number.isNaN(at.getTime())) return ""
  return at.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/**
 * Timeline row marking where a new conversation starts inside a long-running
 * thread. A message typed on Home is placed into an existing chat or Main, so
 * the pair below this row did not follow from the one above it; the divider
 * says so, and says when.
 *
 * Placement is a guess, so the row is also where a wrong guess is undone: its
 * one action moves the conversation below it into a chat of its own. One press,
 * no dialog: the chat is created and opened. Pressed while the reply is still
 * being written, the move waits for the reply and then happens by itself.
 *
 * It does not carry the `message-pair` class: the scroll machinery and the
 * simulator probe treat that class as an anchor row.
 */
export const ConversationStartMarker: Component<
  ConversationStartMarkerProps
> = (props) => {
  const t = useT()
  const when = () => formatConversationStart(props.at)
  return (
    // A group, not a separator: a separator's children are presentational, and
    // the move action inside it has to be reachable.
    //
    // The row is sized against its own column, not the window: the chat column
    // is narrow on a phone and also on a desktop with both side panes open.
    // Wide, it reads as one line: rule, label, time, action, rule. Narrow, the
    // action drops to a line of its own under the label instead of running off
    // the edge.
    <div
      role="group"
      aria-label={
        when()
          ? t(msg("New conversation, {{when}}"), { when: when() })
          : t(msg("New conversation"))
      }
      data-testid="conversation-start-marker"
      class="@container w-full pt-6 pb-3"
    >
      <div class="flex flex-wrap items-center justify-center gap-x-3 text-xs font-semibold text-muted-foreground">
        <span aria-hidden="true" class="h-px min-w-4 flex-1 bg-border" />
        <span class="shrink-0 text-foreground">
          <T>New conversation</T>
        </span>
        <Show when={when()}>
          <span aria-hidden="true">·</span>
          <time class="shrink-0 font-normal" datetime={props.at.toISOString()}>
            {when()}
          </time>
        </Show>
        <Show when={props.onMove}>
          {(onMove) => (
            <button
              type="button"
              onClick={() => onMove()()}
              disabled={props.moving || props.disabled}
              aria-busy={props.moving ? "true" : "false"}
              aria-pressed={props.queued ? "true" : undefined}
              title={
                props.queued
                  ? t(msg("Press again to keep it in this chat"))
                  : t(msg("Move this conversation into a chat of its own"))
              }
              data-testid="conversation-start-move"
              class="order-2 inline-flex min-h-11 shrink-0 basis-full items-center justify-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-60 @md:order-1 @md:min-h-8 @md:basis-auto"
            >
              <CornerUpRight class="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {props.moving ? (
                  <T>Moving</T>
                ) : props.queued ? (
                  <T>Moving when the reply finishes</T>
                ) : (
                  <T>Move to new chat</T>
                )}
              </span>
            </button>
          )}
        </Show>
        <span
          aria-hidden="true"
          class="order-1 h-px min-w-4 flex-1 bg-border @md:order-2"
        />
      </div>
    </div>
  )
}
