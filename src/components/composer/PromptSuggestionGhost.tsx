import { ArrowUp, CornerDownLeft, X } from "lucide-solid"
import { createEffect, createMemo, onCleanup } from "solid-js"
import { msg, useT } from "@/i18n"
import type { PromptSuggestion } from "@/hooks/usePromptSuggestions"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import "./promptSuggestionGhost.css"

function parsePx(value: string | null | undefined): number {
  const parsed = Number.parseFloat(value ?? "")
  return Number.isFinite(parsed) ? parsed : 0
}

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

// Copy explicit longhands rather than CSS shorthands ("font", "padding"),
// because WebKit and Firefox can serialize shorthands as "" when longhands
// differ, dropping typography or padding sync and letting the overlay drift.
const COPIED_PROPERTIES = [
  "direction",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-variant-ligatures",
  "font-variation-settings",
  "font-weight",
  "hyphens",
  "letter-spacing",
  "line-height",
  "overflow-wrap",
  "padding-top",
  "padding-right",
  "padding-left",
  "tab-size",
  "text-indent",
  "text-rendering",
  "text-transform",
  "white-space",
  "word-break",
  "word-spacing",
] as const

/**
 * Measures the rendered end of the draft inside a TipTap rich-text composer
 * relative to the editor's scrolled content box. Measuring the live DOM keeps
 * inline markdown (code spans, bold, italic) and line-height shifts aligned so
 * ghost text starts right after the caret instead of overlapping typed text.
 */
export function measureRichPrefixEnd(
  editor: HTMLElement,
  contentLeft: number,
  contentTop: number,
  contentWidth: number,
  lineHeight: number
): { x: number; top: number } | null {
  if (editor.getAttribute("data-composer-rich-text") !== "true") return null
  const lastBlock = editor.lastElementChild
  if (!lastBlock) return null
  const blockRect = lastBlock.getBoundingClientRect()
  if (blockRect.width === 0 && blockRect.height === 0) return null

  // An empty last list item has no text to measure; its caret sits after the
  // bullet, not at the field's edge.
  if (lastBlock.matches("ul, ol")) {
    const lastLine = Array.from(lastBlock.querySelectorAll("p")).at(-1)
    if (lastLine && !(lastLine.textContent ?? "").replace(/\u200b/g, "")) {
      const lineRect = lastLine.getBoundingClientRect()
      return {
        x: Math.max(0, lineRect.left - contentLeft),
        top: Math.max(0, lineRect.bottom - lineHeight - contentTop),
      }
    }
  }

  const walker = document.createTreeWalker(lastBlock, NodeFilter.SHOW_TEXT)
  let lastRect: DOMRect | null = null
  let lastParent: HTMLElement | null = null
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = node.textContent ?? ""
    if (!text.replace(/\u200b/g, "")) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const rects = range.getClientRects()
    for (let i = rects.length - 1; i >= 0; i--) {
      const rect = rects[i]
      if (rect && rect.width > 0) {
        lastRect = rect
        lastParent = node.parentElement
        break
      }
    }
  }

  if (!lastRect) {
    return {
      x: 0,
      top: Math.max(0, blockRect.top - contentTop),
    }
  }

  if (blockRect.bottom - lastRect.bottom >= lineHeight * 0.75) {
    return {
      x: 0,
      top: Math.max(0, blockRect.bottom - lineHeight - contentTop),
    }
  }

  // Include horizontal padding/borders on inline styled ancestors (e.g. <code>)
  // so the ghost starts after the pill rather than inside its right padding.
  let right = lastRect.right
  let ancestor = lastParent
  while (ancestor && ancestor !== lastBlock && lastBlock.contains(ancestor)) {
    const parentRects = ancestor.getClientRects()
    for (let i = parentRects.length - 1; i >= 0; i--) {
      const parentRect = parentRects[i]
      if (
        parentRect &&
        (parentRect.width > 0 || parentRect.height > 0) &&
        Math.abs(parentRect.bottom - lastRect.bottom) <= lineHeight
      ) {
        if (parentRect.right > right) right = parentRect.right
        break
      }
    }
    ancestor = ancestor.parentElement
  }

  const lineTop = Math.max(blockRect.top, blockRect.bottom - lineHeight)
  const clampedWidth = Math.max(0, contentWidth)
  return {
    x: Math.min(clampedWidth, Math.max(0, right - contentLeft)),
    top: Math.max(0, lineTop - contentTop),
  }
}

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
  /**
   * Send a whole-prompt (follow-up) suggestion as it is. When given, the touch
   * row's primary button sends in one tap (FB-146) instead of inserting the
   * text and waiting for a second tap on Send; tapping the ghost text itself
   * still inserts it for editing. With a fine pointer a follow-up's text lets
   * clicks through to the field instead (DITTO-4303, CSS).
   */
  onSend?: () => void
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
  const wholePrompt = () => current()?.mode === "followup"
  const acceptKey = () => (wholePrompt() ? t(msg("Space")) : "Tab")
  const complete = () => !!props.suggestion?.complete
  const sends = () => wholePrompt() && !!props.onSend
  let mirror: HTMLDivElement | undefined
  let mirrorContent: HTMLDivElement | undefined
  let mirrorSpacer: HTMLSpanElement | undefined
  let mirrorPrefix: HTMLSpanElement | undefined
  let prefixMirror: HTMLDivElement | undefined
  let overlay: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  let overlaySpacer: HTMLSpanElement | undefined
  let overlayPrefix: HTMLSpanElement | undefined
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
    if (
      !suggestion ||
      !textarea ||
      !mirror ||
      !mirrorContent ||
      !mirrorSpacer ||
      !mirrorPrefix ||
      !prefixMirror ||
      !overlay ||
      !content ||
      !overlaySpacer ||
      !overlayPrefix
    )
      return
    const style = getComputedStyle(textarea)
    const basePaddingBottom = Math.max(
      0,
      parsePx(style.paddingBottom) - appliedTail
    )
    const borderLeft = parsePx(style.borderLeftWidth)
    const borderRight = parsePx(style.borderRightWidth)
    const borderTop = parsePx(style.borderTopWidth)
    const borderBottom = parsePx(style.borderBottomWidth)
    const paddingTop = parsePx(style.paddingTop)
    const paddingLeft = parsePx(style.paddingLeft)
    const paddingRight = parsePx(style.paddingRight)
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
    const width = textarea.clientWidth + borderLeft + borderRight
    // The overlay paints over the field's own box, measured in the overlay's
    // containing block so nested positioned wrappers (like the rich-text
    // editor shell) never displace the ghost.
    const fieldRect = textarea.getBoundingClientRect()
    const overlayParent = overlay.offsetParent
    const useMeasuredBox = Boolean(
      overlayParent && (fieldRect.width > 0 || fieldRect.height > 0)
    )
    if (useMeasuredBox && overlayParent) {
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
    } else {
      setStyle(overlay, "top", `${textarea.offsetTop}px`)
      setStyle(overlay, "left", `${textarea.offsetLeft}px`)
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
    const parsedLineHeight = parseFloat(style.lineHeight)
    const lineHeight =
      Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
        ? parsedLineHeight
        : (parseFloat(style.fontSize) || 16) * 1.375
    const contentWidth = Math.max(
      0,
      textarea.clientWidth - paddingLeft - paddingRight
    )
    const richEnd =
      suggestion.prefix.length > 0 &&
      (fieldRect.width > 0 || fieldRect.height > 0)
        ? measureRichPrefixEnd(
            textarea,
            fieldRect.left + borderLeft + paddingLeft,
            fieldRect.top + borderTop + paddingTop - textarea.scrollTop,
            contentWidth,
            lineHeight
          )
        : null
    if (richEnd) {
      const topPx = `${richEnd.top}px`
      const widthPx = `${richEnd.x}px`
      setStyle(mirrorContent, "padding-top", topPx)
      setStyle(content, "padding-top", topPx)
      setStyle(mirrorSpacer, "display", "inline-block")
      setStyle(mirrorSpacer, "width", widthPx)
      setStyle(overlaySpacer, "display", "inline-block")
      setStyle(overlaySpacer, "width", widthPx)
      setStyle(mirrorPrefix, "display", "none")
      setStyle(overlayPrefix, "display", "none")
    } else {
      setStyle(mirrorContent, "padding-top", "")
      setStyle(content, "padding-top", "")
      setStyle(mirrorSpacer, "display", "")
      setStyle(mirrorSpacer, "width", "")
      setStyle(overlaySpacer, "display", "")
      setStyle(overlaySpacer, "width", "")
      setStyle(mirrorPrefix, "display", "")
      setStyle(overlayPrefix, "display", "")
    }
    const borders = borderTop + borderBottom
    const padding = paddingTop + basePaddingBottom
    const desired = Math.ceil(
      Math.max(
        mirror.scrollHeight + borders,
        content.getBoundingClientRect().height + padding + borders
      )
    )
    const maxHeight = parseFloat(style.maxHeight)
    const cap = Math.min(200, Number.isFinite(maxHeight) ? maxHeight : 200)
    const nextHeight = Math.min(cap, desired)
    const overlayHeight = useMeasuredBox
      ? Math.max(fieldRect.height, nextHeight)
      : Math.max(textarea.offsetHeight, nextHeight)
    setStyle(overlay, "height", `${overlayHeight}px`)
    const prefixHeight = richEnd
      ? Math.max(0, textarea.scrollHeight - appliedTail)
      : prefixMirror.scrollHeight
    const tail =
      desired > cap
        ? Math.max(0, Math.ceil(mirror.scrollHeight - prefixHeight))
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
    props.onHeight(nextHeight)
    if (tail > 0 && follow) {
      textarea.scrollTop = textarea.scrollHeight
      revealedScrollTop = textarea.scrollTop
    }
    setStyle(content, "transform", `translateY(-${textarea.scrollTop}px)`)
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

  // One observer per active suggestion on a field, not one per streamed delta,
  // and none while idle so composer mounts/remounts skip textarea.offsetParent
  // forced layout and observer overhead.
  const hasSuggestion = createMemo(() => Boolean(props.suggestion))
  createEffect(
    () => ({
      textarea: props.textarea,
      active: hasSuggestion(),
    }),
    ({ textarea, active }) => {
      if (textarea !== tailTarget) clearTail()
      if (!active || !textarea || typeof ResizeObserver === "undefined") return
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
        <div
          ref={(node) => {
            mirrorContent = node
          }}
        >
          <span
            ref={(node) => {
              mirrorSpacer = node
            }}
            class="prompt-suggestion-caret-spacer"
          />
          <span
            ref={(node) => {
              mirrorPrefix = node
            }}
          >
            {current()?.prefix || KEEP}
          </span>
          <span>{current()?.text || KEEP}</span>
          {/* Static twins of the overlay's keycaps, so the measured height
              wraps exactly where the painted ghost does. */}
          <span class="prompt-suggestion-keys">
            <kbd class="prompt-suggestion-key prompt-suggestion-key--accept">
              <span class="prompt-suggestion-key-cap">{acceptKey()}</span>
              <span class="prompt-suggestion-key-label">
                {t(msg("Accept"))}
              </span>
            </kbd>
            <kbd class="prompt-suggestion-key prompt-suggestion-key--dismiss">
              <span class="prompt-suggestion-key-cap">Esc</span>
              <span class="prompt-suggestion-key-label">
                {t(msg("Dismiss"))}
              </span>
            </kbd>
          </span>
        </div>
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
          <span
            ref={(node) => {
              overlaySpacer = node
            }}
            class="prompt-suggestion-caret-spacer"
          />
          <span
            ref={(node) => {
              overlayPrefix = node
            }}
            class="invisible"
          >
            {current()?.prefix || KEEP}
          </span>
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
                complete()
                  ? `${t(msg("Accept"))} (${acceptKey()})`
                  : t(msg("Suggesting…"))
              }
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (complete()) props.onAccept()
              }}
            >
              <span class="prompt-suggestion-key-cap">{acceptKey()}</span>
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
        aria-hidden={current() ? undefined : "true"}
        inert={current() ? undefined : true}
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
          data-action={sends() ? "send" : "insert"}
          onClick={() => {
            if (!complete()) return
            if (sends()) props.onSend?.()
            else props.onAccept()
          }}
          // Labelled once the candidate is final; while streaming the visible
          // "Suggesting…" names it, so the attribute is not rewritten per delta.
          aria-label={
            complete()
              ? `${sends() ? t(msg("Send")) : t(msg("Insert suggestion"))}: ${current()?.text ?? ""}`
              : undefined
          }
        >
          <span class="prompt-suggestion-accept-face">
            {sends() ? (
              <ArrowUp aria-hidden="true" class="prompt-suggestion-icon" />
            ) : (
              <CornerDownLeft
                aria-hidden="true"
                class="prompt-suggestion-icon"
              />
            )}
            <span>
              {!complete()
                ? t(msg("Suggesting…"))
                : sends()
                  ? t(msg("Send"))
                  : wholePrompt()
                    ? t(msg("Press space to accept"))
                    : t(msg("Insert suggestion"))}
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
