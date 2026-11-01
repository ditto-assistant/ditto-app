import { type Component, Show } from "solid-js"
import { ChevronDown } from "@/components/shell/AppIcons"
import { T } from "@/i18n"
import type { ScrollToBottomControl } from "./ChatScrollView"

/**
 * "Jump to latest", floating over the bottom of the feed (ChatFeed.css,
 * `.chat-jump-overlay`). It used to be a layout state of the composer deck,
 * where every show/hide resized the composer and with it the scroller; as an
 * absolutely positioned overlay it never changes either.
 */
export const JumpToLatestOverlay: Component<{
  control: ScrollToBottomControl | null
}> = (props) => (
  <Show when={props.control?.visible ? props.control : null}>
    {(control) => (
      <button
        type="button"
        class="chat-jump-overlay"
        data-testid="chat-jump-to-latest"
        data-streaming={control().isStreaming ? "true" : undefined}
        aria-label={control().label}
        aria-describedby="chat-jump-to-latest-description"
        onClick={(event) => {
          event.preventDefault()
          control().activate()
        }}
      >
        <ChevronDown size={16} aria-hidden="true" />
        <span>
          <T>Jump to latest</T>
        </span>
        <span id="chat-jump-to-latest-description" class="sr-only">
          {control().description}
        </span>
      </button>
    )}
  </Show>
)
