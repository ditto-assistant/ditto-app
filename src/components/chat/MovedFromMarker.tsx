import { CornerUpLeft } from "lucide-solid"
import { type Component, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"

interface MovedFromMarkerProps {
  /**
   * The title of the chat this conversation was moved out of. Omit when that
   * chat is not among the loaded ones; the row then says "another chat".
   */
  from?: string
  /**
   * Put the conversation back. Omit where that cannot happen right now (a
   * reply is still being written) and the action is not shown.
   */
  onMoveBack?: () => void
  /** The move back is in flight: the action is disabled and says so. */
  moving?: boolean
}

/**
 * The first row of a chat that was created by moving a conversation out of
 * another one. It says where the conversation came from and is where that move
 * is undone: its one action returns everything in this chat to the chat it
 * left.
 *
 * It mirrors the "New conversation" divider, which is where the move was made,
 * so the way out and the way back look and sit alike. Like that divider it
 * does not carry the `message-pair` class, which the scroll machinery and the
 * simulator probe treat as an anchor row.
 */
export const MovedFromMarker: Component<MovedFromMarkerProps> = (props) => {
  const t = useT()
  const label = () =>
    props.from
      ? t(msg("Moved from {{chat}}"), { chat: props.from })
      : t(msg("Moved from another chat"))
  return (
    // Sized against its own column, as the divider is: one line when there is
    // room, and the action on a line of its own when there is not.
    <div
      role="group"
      aria-label={label()}
      data-testid="moved-from-marker"
      class="@container w-full pt-2 pb-3"
    >
      <div class="flex flex-wrap items-center justify-center gap-x-3 text-xs font-semibold text-muted-foreground">
        <span aria-hidden="true" class="h-px min-w-4 flex-1 bg-border" />
        <span class="max-w-[70%] truncate text-foreground">{label()}</span>
        <Show when={props.onMoveBack}>
          {(onMoveBack) => (
            <button
              type="button"
              onClick={() => onMoveBack()()}
              disabled={props.moving}
              aria-busy={props.moving ? "true" : "false"}
              title={t(
                msg("Put everything in this chat back where it came from")
              )}
              data-testid="moved-from-move-back"
              class="order-2 inline-flex min-h-11 shrink-0 basis-full items-center justify-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-60 @md:order-1 @md:min-h-8 @md:basis-auto"
            >
              <CornerUpLeft class="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {props.moving ? <T>Moving back</T> : <T>Move back</T>}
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
