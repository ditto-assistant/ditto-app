import { CornerDownLeft, X } from "lucide-solid"
import { createEffect, onCleanup } from "solid-js"
import { msg, useT } from "@/i18n"
import type { PromptSuggestion } from "@/hooks/usePromptSuggestions"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import "./promptSuggestionGhost.css"

// Writes only when the value differs: an identical inline-style write still
// marks the element for a style recalc, and update() runs once per streamed
// delta while the person may be typing.
function setStyle(target: HTMLElement, property: string, value: string) {
  if (target.style.getPropertyValue(property) !== value)
    target.style.setProperty(property, value)
}

// Placeholder text for an idle node. Solid removes and recreates a text node
// whose value becomes "", and that insertion is what re-runs the shell's
// :has() rules; a zero-width space keeps the same node alive.
const KEEP = "\u200b"

/** The suggestion's Insert/Dismiss row; focus inside it still counts as the
 * composer's (SendMessage keeps the suggestion and restores focus). */
export const PROMPT_SUGGESTION_ACTIONS_SELECTOR =
  "[data-prompt-suggestion-actions]"

const COPIED_PROPERTIES = [
  "font",
  "font-size",
  "line-height",
  "letter-spacing",
  "padding",
  "text-indent",
  "word-spacing",
  "tab-size",
] as const

/**
 * Ghost text for the composer's autocomplete/follow-up suggestion.
 *
 * Its nodes stay mounted and are toggled with `hidden` instead of being
 * created and removed with each suggestion (FB-80, ditto-app#3757). Inserting
 * or removing an element anywhere under the shell makes Chrome re-evaluate the
 * shell's `:has()` rules on `html`, `body` and `.product-shell`, which restyled
 * ~420 sidebar/shell elements (~90 ms at 4× CPU) every time a suggestion
 * appeared or the next keystroke cleared it. `hidden` has the same effect,
 * because shell `:has()` arguments mention it. Toggling an attribute only this
 * component uses, and updating text nodes in place, keeps that work local to
 * the composer.
 */
export function PromptSuggestionGhost(props: {
  suggestion: PromptSuggestion | null
  scrollTop: number
  onAccept: () => void
  onDismiss: () => void
  /** Focus entered or left the Insert/Dismiss buttons. */
  onActionsFocusChange?: () => void
  /** Return focus to the draft, under the composer's own focus policy. */
  onRestoreFocus?: () => void
  textarea: ComposerTextElement | undefined
  onHeight: (height: number) => void
}) {
  const t = useT()
  const current = () => props.suggestion
  const complete = () => !!props.suggestion?.complete
  let mirror: HTMLDivElement | undefined
  let prefixMirror: HTMLDivElement | undefined
  let overlay: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  // Padding this component adds under the draft so the capped textarea can
  // scroll to the end of a suggestion that does not fit (a textarea's scroll
  // range is its own text, so the ghost would otherwise sit below it, unreachable).
  let appliedTail = 0
  let tailTarget: ComposerTextElement | undefined
  // Where this component last scrolled the field to reveal the suggestion.
  let revealedScrollTop: number | undefined
  const clearTail = () => {
    tailTarget?.style.removeProperty("padding-bottom")
    tailTarget = undefined
    appliedTail = 0
    revealedScrollTop = undefined
  }
  onCleanup(clearTail)

  const update = () => {
    const suggestion = props.suggestion
    const textarea = props.textarea
    if (!suggestion || !textarea || !mirror || !prefixMirror || !overlay) return
    if (!content) return
    const style = getComputedStyle(textarea)
    const basePaddingBottom =
      parseFloat(style.paddingBottom || "0") - appliedTail
    const targets = [mirror, prefixMirror, overlay]
    // A scrollbar introduced while a delta is wrapping would narrow only the
    // painted ghost, leaving a full-width mirror permanently one line short.
    setStyle(overlay, "overflow-y", "hidden")
    for (const property of COPIED_PROPERTIES) {
      const value = style.getPropertyValue(property)
      for (const target of targets) setStyle(target, property, value)
    }
    // Wrap at the textarea's own text width: once the draft overflows, its
    // scrollbar narrows the field and the ghost has to wrap with it.
    const width =
      textarea.clientWidth +
      parseFloat(style.borderLeftWidth || "0") +
      parseFloat(style.borderRightWidth || "0")
    // The overlay paints over the field's own box, measured in the overlay's
    // containing block so nested positioned wrappers (like the rich-text
    // editor shell) never displace the ghost.
    const fieldRect = textarea.getBoundingClientRect()
    const overlayParent = overlay.offsetParent
    if (overlayParent && (fieldRect.width > 0 || fieldRect.height > 0)) {
      const parentRect = overlayParent.getBoundingClientRect()
      setStyle(
        overlay,
        "top",
        `${fieldRect.top - parentRect.top - overlayParent.clientTop + overlayParent.scrollTop}px`
      )
      setStyle(
        overlay,
        "left",
        `${fieldRect.left - parentRect.left - overlayParent.clientLeft + overlayParent.scrollLeft}px`
      )
      setStyle(overlay, "height", `${fieldRect.height}px`)
    } else {
      setStyle(overlay, "top", `${textarea.offsetTop}px`)
      setStyle(overlay, "left", `${textarea.offsetLeft}px`)
      setStyle(overlay, "height", `${textarea.offsetHeight}px`)
    }
    for (const target of targets) {
      setStyle(target, "border-style", "solid")
      setStyle(target, "border-color", "transparent")
      setStyle(target, "border-width", style.borderWidth)
      setStyle(target, "box-sizing", "border-box")
      setStyle(target, "padding-bottom", `${basePaddingBottom}px`)
      setStyle(target, "right", "auto")
      setStyle(target, "width", `${width}px`)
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
    const textBottom = textarea.scrollHeight - appliedTail - basePaddingBottom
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

  // Deltas arrive faster than layout matters; measure at most once per task.
  let scheduled = false
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const schedule = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!disposed) update()
    })
  }

  // One observer per field, not one per streamed delta.
  createEffect(
    () => props.textarea,
    (textarea) => {
      if (textarea !== tailTarget) clearTail()
      if (!textarea || typeof ResizeObserver === "undefined") return
      const observer = new ResizeObserver(() => {
        if (props.suggestion) schedule()
      })
      observer.observe(textarea)
      // The field can move without resizing (a row added above it inside the
      // same container); the container's size changes then.
      const container = textarea.offsetParent ?? textarea.parentElement
      if (container) observer.observe(container)
      return () => observer.disconnect()
    }
  )

  // Whether a button in the actions row has focus. Hiding that row when the
  // suggestion clears for another reason would drop focus on the page.
  let actionsFocused = false
  createEffect(
    () => ({ suggestion: props.suggestion, textarea: props.textarea }),
    ({ suggestion, textarea }) => {
      if (!suggestion || !textarea) {
        if (actionsFocused) {
          actionsFocused = false
          props.onRestoreFocus?.()
        }
        clearTail()
        props.onHeight(0)
        return
      }
      schedule()
    }
  )

  return (
    <>
      <div
        ref={(node) => {
          mirror = node
        }}
        class="prompt-suggestion-mirror"
        aria-hidden="true"
        data-prompt-suggestion-idle={current() ? undefined : ""}
      >
        {/* One expression keeps one text node, updated in place. */}
        {(current()?.prefix ?? "") + (current()?.text ?? "") || KEEP}
        {/* Static twins of the overlay's keycaps, so the measured height
            wraps exactly where the painted ghost does. */}
        <span class="prompt-suggestion-keys">
          <kbd class="prompt-suggestion-key prompt-suggestion-key--accept">
            <span class="prompt-suggestion-key-cap">Tab</span>
            <span class="prompt-suggestion-key-label">{t(msg("Accept"))}</span>
          </kbd>
          <kbd class="prompt-suggestion-key prompt-suggestion-key--dismiss">
            <span class="prompt-suggestion-key-cap">Esc</span>
            <span class="prompt-suggestion-key-label">{t(msg("Dismiss"))}</span>
          </kbd>
        </span>
      </div>
      <div
        ref={(node) => {
          prefixMirror = node
        }}
        class="prompt-suggestion-mirror"
        aria-hidden="true"
        data-prompt-suggestion-idle={current() ? undefined : ""}
      >
        {/* The zero-width space keeps a trailing newline's empty line, as the
            textarea does. */}
        {(current()?.prefix ?? "") + "​"}
      </div>
      <div
        ref={(node) => {
          overlay = node
        }}
        class="prompt-suggestion-ghost composer-mention-overlay"
        data-testid="prompt-suggestion-ghost"
        data-mode={current()?.mode}
        // Absent while idle: the ghost is always mounted, and other surfaces
        // (and the scroll harness) query [data-streaming="true"] page-wide.
        data-streaming={current() ? (complete() ? "false" : "true") : undefined}
        aria-hidden="true"
        data-prompt-suggestion-idle={current() ? undefined : ""}
      >
        <div
          ref={(node) => {
            content = node
          }}
          style={{ transform: `translateY(-${props.scrollTop}px)` }}
        >
          <span class="invisible">{current()?.prefix || KEEP}</span>
          <span
            role="button"
            tabindex={-1}
            class="prompt-suggestion-text"
            data-ready={complete() ? "true" : "false"}
            data-testid="prompt-suggestion-text"
            onPointerDown={(event) => event.preventDefault()}
            onClick={props.onAccept}
          >
            {current()?.text || KEEP}
          </span>
          {/* Pointer affordances for the Tab/Escape shortcuts. The overlay is
              aria-hidden; assistive technology gets the native buttons below. */}
          <span class="prompt-suggestion-keys">
            <kbd
              class="prompt-suggestion-key prompt-suggestion-key--accept"
              data-action="accept"
              data-ready={complete() ? "true" : "false"}
              data-testid="prompt-suggestion-key"
              title={
                complete() ? `${t(msg("Accept"))} (Tab)` : t(msg("Suggesting…"))
              }
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (complete()) props.onAccept()
              }}
            >
              <span class="prompt-suggestion-key-cap">Tab</span>
              <span class="prompt-suggestion-key-label">
                {t(msg("Accept"))}
              </span>
            </kbd>
            <kbd
              class="prompt-suggestion-key prompt-suggestion-key--dismiss"
              data-action="dismiss"
              data-ready="true"
              data-testid="prompt-suggestion-dismiss-key"
              title={`${t(msg("Dismiss"))} (Esc)`}
              onPointerDown={(event) => event.preventDefault()}
              onClick={props.onDismiss}
            >
              <span class="prompt-suggestion-key-cap">Esc</span>
              <span class="prompt-suggestion-key-label">
                {t(msg("Dismiss"))}
              </span>
            </kbd>
          </span>
        </div>
      </div>
      {/* Visible on touch. With a fine pointer the inline keycaps and Tab/Escape
          act instead, and these stay in the accessibility tree, visually
          hidden until focused (CSS). */}
      <div
        class="prompt-suggestion-actions"
        data-prompt-suggestion-actions=""
        data-testid="prompt-suggestion-actions"
        data-prompt-suggestion-idle={current() ? undefined : ""}
        // Escape is shown as the dismiss shortcut; honour it here too, where
        // the textarea's own key handler does not see it.
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.isComposing) return
          event.preventDefault()
          props.onDismiss()
        }}
        onFocusIn={() => {
          actionsFocused = true
          props.onActionsFocusChange?.()
        }}
        onFocusOut={(event) => {
          const next = event.relatedTarget
          if (!(next instanceof Node) || !event.currentTarget.contains(next))
            actionsFocused = false
          props.onActionsFocusChange?.()
        }}
      >
        <button
          type="button"
          class="prompt-suggestion-accept"
          data-testid="prompt-suggestion-accept"
          // aria-disabled rather than disabled: a :disabled/:enabled flip is a
          // pseudo-class change, and app.css has a `:has(... :disabled)` rule,
          // so the real attribute restyled the whole shell on every completion.
          aria-disabled={complete() ? undefined : "true"}
          // Not a tab stop until it can act, as native `disabled` was.
          tabindex={complete() ? undefined : -1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (complete()) props.onAccept()
          }}
          // Labelled once the candidate is final; while streaming the visible
          // "Suggesting…" names it, so the attribute is not rewritten per delta.
          aria-label={
            complete()
              ? `${t(msg("Insert suggestion"))}: ${current()?.text ?? ""}`
              : undefined
          }
        >
          <span class="prompt-suggestion-accept-face">
            <CornerDownLeft aria-hidden="true" class="prompt-suggestion-icon" />
            <span>
              {complete() ? t(msg("Insert suggestion")) : t(msg("Suggesting…"))}
            </span>
          </span>
        </button>
        <button
          type="button"
          class="prompt-suggestion-dismiss"
          data-testid="prompt-suggestion-dismiss"
          aria-label={t(msg("Dismiss"))}
          title={t(msg("Dismiss"))}
          onPointerDown={(event) => event.preventDefault()}
          onClick={props.onDismiss}
        >
          <span class="prompt-suggestion-dismiss-face">
            <X aria-hidden="true" class="prompt-suggestion-icon" />
          </span>
        </button>
      </div>
      {/* Mounted for the ghost's lifetime, so a polite live region rather than
          role="status": the composer's own status regions keep that role, and
          toggling role would hit the shell's :has([role=…]) rules. */}
      <span class="sr-only" aria-live="polite" aria-atomic="true">
        {complete()
          ? `${t(msg("Suggested prompt"))}: ${current()?.text ?? ""}`
          : KEEP}
      </span>
    </>
  )
}
