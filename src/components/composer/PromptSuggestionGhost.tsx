import { createEffect, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import type { PromptSuggestion } from "@/hooks/usePromptSuggestions"
import "./promptSuggestionGhost.css"

export function PromptSuggestionGhost(props: {
  suggestion: PromptSuggestion | null
  scrollTop: number
  onAccept: () => void
  onDismiss: () => void
  textarea: HTMLTextAreaElement | undefined
  onHeight: (height: number) => void
}) {
  const t = useT()
  let mirror: HTMLDivElement | undefined
  let overlay: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  createEffect(
    () => ({ suggestion: props.suggestion, textarea: props.textarea }),
    ({ suggestion, textarea }) => {
      if (!suggestion || !textarea || !mirror || !overlay) {
        props.onHeight(0)
        return
      }
      const update = () => {
        if (!mirror || !overlay || !content) return
        const style = getComputedStyle(textarea)
        // A scrollbar introduced while a delta is wrapping would narrow only the
        // painted ghost, leaving a full-width mirror permanently one line short.
        overlay.style.overflowY = "hidden"
        for (const property of [
          "font",
          "font-size",
          "line-height",
          "letter-spacing",
          "padding",
          "text-indent",
          "word-spacing",
          "tab-size",
        ])
          for (const target of [mirror, overlay])
            target.style.setProperty(property, style.getPropertyValue(property))
        for (const target of [mirror, overlay]) {
          target.style.borderStyle = "solid"
          target.style.borderColor = "transparent"
          target.style.borderWidth = style.borderWidth
        }
        const borders =
          parseFloat(style.borderTopWidth || "0") +
          parseFloat(style.borderBottomWidth || "0")
        const padding =
          parseFloat(style.paddingTop || "0") +
          parseFloat(style.paddingBottom || "0")
        const desired = Math.ceil(
          Math.max(
            mirror.scrollHeight + borders,
            content.getBoundingClientRect().height + padding + borders
          )
        )
        props.onHeight(Math.min(200, desired))
        overlay.style.overflowY = desired > 200 ? "auto" : "hidden"
      }
      let disposed = false
      queueMicrotask(() => {
        if (!disposed) update()
      })
      const observer =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(update)
      observer?.observe(textarea)
      return () => {
        disposed = true
        observer?.disconnect()
      }
    }
  )
  return (
    <Show when={props.suggestion}>
      {(suggestion) => (
        <>
          <div
            ref={(node) => {
              mirror = node
            }}
            class="prompt-suggestion-mirror"
            aria-hidden="true"
          >
            {suggestion().prefix}
            {suggestion().text}
          </div>
          <div
            ref={(node) => {
              overlay = node
            }}
            class="prompt-suggestion-ghost composer-mention-overlay"
            data-testid="prompt-suggestion-ghost"
            data-mode={suggestion().mode}
            data-streaming={!suggestion().complete ? "true" : "false"}
            aria-hidden="true"
          >
            <div
              ref={(node) => {
                content = node
              }}
              style={{ transform: `translateY(-${props.scrollTop}px)` }}
            >
              <span class="invisible">{suggestion().prefix}</span>
              <span
                role="button"
                tabindex={-1}
                class="prompt-suggestion-text"
                data-ready={suggestion().complete ? "true" : "false"}
                data-testid="prompt-suggestion-text"
                onPointerDown={(event) => event.preventDefault()}
                onClick={props.onAccept}
              >
                {suggestion().text}
              </span>
            </div>
          </div>
          <div
            class="prompt-suggestion-actions"
            data-testid="prompt-suggestion-actions"
          >
            <button
              type="button"
              class="prompt-suggestion-accept"
              data-testid="prompt-suggestion-accept"
              disabled={!suggestion().complete}
              onPointerDown={(event) => event.preventDefault()}
              onClick={props.onAccept}
              aria-label={`${t(msg("Insert suggested prompt"))}: ${suggestion().text}`}
            >
              <Show when={suggestion().complete} fallback={<T>Suggesting…</T>}>
                <T>Insert suggestion</T>
                <kbd aria-hidden="true">Tab</kbd>
              </Show>
            </button>
            <button
              type="button"
              class="prompt-suggestion-dismiss"
              onPointerDown={(event) => event.preventDefault()}
              onClick={props.onDismiss}
            >
              <T>Dismiss</T>
            </button>
          </div>
          <Show when={suggestion().complete}>
            <span class="sr-only" role="status">
              <T>Suggested prompt</T>: {suggestion().text}
            </span>
          </Show>
        </>
      )}
    </Show>
  )
}
