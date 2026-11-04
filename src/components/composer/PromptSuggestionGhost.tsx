import { createEffect, onCleanup, Show } from "solid-js"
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
  let prefixMirror: HTMLDivElement | undefined
  let overlay: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  // Padding this component adds under the draft so the capped textarea can
  // scroll to the end of a suggestion that does not fit (a textarea's scroll
  // range is its own text, so the ghost would otherwise sit below it, unreachable).
  let appliedTail = 0
  let tailTarget: HTMLTextAreaElement | undefined
  // Where this component last scrolled the field to reveal the suggestion.
  let revealedScrollTop: number | undefined
  const clearTail = () => {
    tailTarget?.style.removeProperty("padding-bottom")
    tailTarget = undefined
    appliedTail = 0
    revealedScrollTop = undefined
  }
  onCleanup(clearTail)
  createEffect(
    () => ({ suggestion: props.suggestion, textarea: props.textarea }),
    ({ suggestion, textarea }) => {
      if (textarea !== tailTarget) clearTail()
      if (!suggestion || !textarea || !mirror || !overlay) {
        clearTail()
        props.onHeight(0)
        return
      }
      const update = () => {
        if (!mirror || !prefixMirror || !overlay || !content) return
        const style = getComputedStyle(textarea)
        const basePaddingBottom =
          parseFloat(style.paddingBottom || "0") - appliedTail
        const targets = [mirror, prefixMirror, overlay]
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
          for (const target of targets)
            target.style.setProperty(property, style.getPropertyValue(property))
        // Wrap at the textarea's own text width: once the draft overflows, its
        // scrollbar narrows the field and the ghost has to wrap with it.
        const width =
          textarea.clientWidth +
          parseFloat(style.borderLeftWidth || "0") +
          parseFloat(style.borderRightWidth || "0")
        for (const target of targets) {
          target.style.borderStyle = "solid"
          target.style.borderColor = "transparent"
          target.style.borderWidth = style.borderWidth
          target.style.boxSizing = "border-box"
          target.style.paddingBottom = `${basePaddingBottom}px`
          target.style.right = "auto"
          target.style.width = `${width}px`
        }
        const borders =
          parseFloat(style.borderTopWidth || "0") +
          parseFloat(style.borderBottomWidth || "0")
        const padding = parseFloat(style.paddingTop || "0") + basePaddingBottom
        const desired = Math.ceil(
          Math.max(
            mirror.scrollHeight + borders,
            content.getBoundingClientRect().height + padding + borders
          )
        )
        const maxHeight = parseFloat(style.maxHeight)
        const cap = Math.min(200, Number.isFinite(maxHeight) ? maxHeight : 200)
        const tail =
          desired > cap
            ? Math.max(
                0,
                Math.ceil(mirror.scrollHeight - prefixMirror.scrollHeight)
              )
            : 0
        // Reveal a suggestion typed at the end of the draft, and keep following
        // it as it streams until the reader scrolls back up to reread. Keeping
        // the caret in view leaves the bottom padding hidden, so "at the end"
        // means the last line of text is showing, not the scroll maximum.
        const textBottom =
          textarea.scrollHeight - appliedTail - basePaddingBottom
        const follow =
          revealedScrollTop === undefined
            ? textarea.selectionEnd === textarea.value.length &&
              textarea.scrollTop + textarea.clientHeight >= textBottom - 2
            : textarea.scrollTop >= revealedScrollTop - 2
        if (tail !== appliedTail) {
          if (tail > 0)
            textarea.style.setProperty(
              "padding-bottom",
              `${basePaddingBottom + tail}px`,
              "important"
            )
          else textarea.style.removeProperty("padding-bottom")
          appliedTail = tail
          tailTarget = textarea
        }
        props.onHeight(Math.min(cap, desired))
        if (tail > 0 && follow) {
          textarea.scrollTop = textarea.scrollHeight
          revealedScrollTop = textarea.scrollTop
        }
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
              prefixMirror = node
            }}
            class="prompt-suggestion-mirror"
            aria-hidden="true"
          >
            {/* The zero-width space keeps a trailing newline's empty line, as the
                textarea does. */}
            {suggestion().prefix}
            {"\u200b"}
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
