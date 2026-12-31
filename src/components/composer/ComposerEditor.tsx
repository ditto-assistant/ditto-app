import { createSignal, onSettled, Show, untrack } from "solid-js"

import type { ComposerTextElement } from "@/lib/chat/composerField"
import { cn } from "@/lib/utils"
import { handleLazyLoadError, isOutdatedChunkError } from "@/lib/updateService"
import type {
  ComposerRichEditorProps,
  ComposerRichEditor as RichEditor,
} from "./ComposerRichEditor"
import { isComposingKey } from "@/lib/isComposingKey"
// Kept with the app stylesheet, whose composer rules are written to follow it.
import "./composerRichEditor.css"

let loaded: typeof RichEditor | undefined
let loading: Promise<void> | undefined

/** Load the rich editor. A failed load is forgotten, so it can be retried. */
export function preloadComposerRichEditor(): Promise<void> {
  loading ??= import("./ComposerRichEditor").then(
    (module) => {
      loaded = module.ComposerRichEditor
    },
    (error: unknown) => {
      loading = undefined
      throw error
    }
  )
  return loading
}

/** Rendered only once `loaded` is set. */
const LoadedRichEditor = (props: ComposerRichEditorProps) => {
  const Rich = loaded!
  return <Rich {...props} />
}

/**
 * The composer's text field from the first frame: a plain textarea until the
 * rich editor has loaded, then the rich editor.
 *
 * TipTap and ProseMirror are about 110 KB compressed, and nobody can type into
 * a message box that is waiting for them. The textarea speaks the same
 * `ComposerTextElement` contract, so drafts, mentions, paste and sending work
 * in it. The editor takes over in one task: it adopts the draft, the selection
 * and the focus before the textarea leaves, so no keystroke has nowhere to go.
 *
 * It never takes over while an IME composition is open, nor while a phone's
 * keyboard is on the textarea: moving focus there resets the keyboard in the
 * middle of a word. Both wait for the composition or the focus to end. If the
 * editor cannot load, the textarea simply stays.
 */
export function ComposerEditor(props: ComposerRichEditorProps) {
  const startsRich = loaded !== undefined
  const [richMounted, setRichMounted] = createSignal(startsRich)
  const [plainMounted, setPlainMounted] = createSignal(!startsRich)
  let plain: HTMLTextAreaElement | undefined
  let composing = false
  let handingOver = false
  let disposed = false

  const takeOver = () => {
    if (disposed || handingOver || !loaded || !plain || composing) return
    if (untrack(() => props.isMobile) && document.activeElement === plain)
      return
    handingOver = true
    setRichMounted(true)
  }

  const adoptRich = (editor: ComposerTextElement) => {
    const field = plain
    if (!field) {
      props.ref?.(editor)
      return
    }
    const focused = document.activeElement === field
    const { selectionStart, selectionEnd, scrollTop } = field
    // The owner writes the current draft into the editor as it adopts it.
    props.ref?.(editor)
    if (focused) {
      editor.focus({ preventScroll: true })
      editor.setSelectionRange(selectionStart, selectionEnd)
      editor.scrollTop = scrollTop
    }
    plain = undefined
    setPlainMounted(false)
  }

  onSettled(() => {
    if (startsRich) return
    const field = plain
    const load = () =>
      preloadComposerRichEditor().then(takeOver, (error: unknown) => {
        if (isOutdatedChunkError(error)) handleLazyLoadError(error)
        else console.warn("[ComposerRichEditor] unavailable", error)
      })
    const retry = () => void load()
    void load()
    window.addEventListener("online", retry)
    if (field) {
      props.ref?.(field)
      if (untrack(() => props.autofocus && !props.disabled && !props.readonly))
        field.focus({ preventScroll: true })
    }
    return () => {
      disposed = true
      window.removeEventListener("online", retry)
    }
  })

  const onPlainKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event)) return
    // As in the rich editor: these Enters are line breaks, which the field
    // makes itself. Every other key is the owner's to act on first.
    const lineBreak =
      event.key === "Enter" &&
      !props.mentionActive &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (event.shiftKey || props.enterKeyBehavior === "newline" || props.isMobile)
    if (!lineBreak) props.onKeyDown?.(event)
  }

  return (
    <>
      <Show when={plainMounted()}>
        <div class="composer-rich-editor-shell">
          <textarea
            ref={(element) => {
              plain = element
            }}
            rows={1}
            data-composer-plain-text="true"
            data-testid={props["data-testid"]}
            data-has-composer-mentions={props["data-has-composer-mentions"]}
            data-has-prompt-suggestion={props["data-has-prompt-suggestion"]}
            aria-label={props["aria-label"]}
            aria-busy={props["aria-busy"]}
            aria-keyshortcuts={props["aria-keyshortcuts"]}
            aria-autocomplete={props["aria-autocomplete"]}
            aria-controls={props["aria-controls"]}
            aria-expanded={props["aria-expanded"]}
            aria-activedescendant={props["aria-activedescendant"]}
            aria-describedby={props["aria-describedby"]}
            placeholder={props.placeholder}
            disabled={props.disabled}
            readonly={props.readonly}
            class={cn("field-sizing-content block", props.class)}
            style={props.style}
            onKeyDown={onPlainKeyDown}
            onKeyUp={(event) => props.onKeyUp?.(event)}
            onSelect={(event) => props.onSelect?.(event)}
            onInput={(event) => props.onInput?.(event)}
            onScroll={(event) => props.onScroll?.(event)}
            onMouseDown={(event) => props.onMouseDown?.(event)}
            onTouchStart={(event) => props.onTouchStart?.(event)}
            onFocus={(event) => props.onFocus?.(event)}
            onBlur={(event) => {
              // Focus moving to the editor that replaces this field is not
              // the person leaving the composer.
              if (handingOver) return
              props.onBlur?.(event)
              takeOver()
            }}
            onCompositionStart={() => {
              composing = true
            }}
            onCompositionEnd={(event) => {
              composing = false
              props.onCompositionEnd?.(event)
              // Some engines send the composition's input event after this one.
              setTimeout(takeOver)
            }}
          />
        </div>
      </Show>
      <Show when={richMounted()}>
        <LoadedRichEditor
          {...props}
          ref={adoptRich}
          // The plain field has already had its turn at taking focus.
          autofocus={startsRich && props.autofocus}
        />
      </Show>
    </>
  )
}
