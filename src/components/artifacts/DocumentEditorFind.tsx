import type { Editor } from "@tiptap/core"
import {
  createMemo,
  createSignal,
  createUniqueId,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { ArrowDown, ArrowUp, X } from "lucide-solid"
import { msg, useT } from "@/i18n"
import {
  clearDocumentEditorSearch,
  findDocumentEditorMatches,
  replaceAllDocumentEditorMatches,
  replaceDocumentEditorMatch,
  reserveDocumentSearchSpace,
  selectDocumentEditorMatch,
} from "./documentEditorEngine"

export default function DocumentEditorFind(props: {
  editor: () => Editor | undefined
  revision: () => number
  canEdit: boolean
  onClose: () => void
}) {
  const t = useT()
  const id = createUniqueId()
  const [query, setQuery] = createSignal("")
  const [replacement, setReplacement] = createSignal("")
  const [replaceOpen, setReplaceOpen] = createSignal(false)
  const [notice, setNotice] = createSignal("")
  let panel: HTMLElement | undefined
  let input: HTMLInputElement | undefined
  onSettled(() => {
    input?.focus()
    if (panel) return reserveDocumentSearchSpace(panel, () => props.editor())
  })
  onCleanup(() => {
    const editor = props.editor()
    if (editor && !editor.isDestroyed) clearDocumentEditorSearch(editor)
  })
  const matches = createMemo(() => {
    props.revision()
    const editor = props.editor()
    return editor ? findDocumentEditorMatches(editor, query()) : []
  })
  const selected = () => {
    props.revision()
    const selection = props.editor()?.state.selection
    return matches().findIndex(
      (match) => match.from === selection?.from && match.to === selection.to
    )
  }
  const next = (direction: 1 | -1) => {
    const editor = props.editor()
    if (editor) selectDocumentEditorMatch(editor, query(), direction)
    setNotice("")
  }
  return (
    <section
      ref={(element) => {
        panel = element
      }}
      class="doc-search-panel"
      role="search"
      aria-label={t(msg("Find in document"))}
      onKeyDown={(event) => {
        if (event.isComposing) return
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          props.onClose()
        }
      }}
    >
      <div class="doc-find-row">
        <label class="sr-only" for={id}>
          {t(msg("Find in document"))}
        </label>
        <input
          id={id}
          ref={(element) => {
            input = element
          }}
          value={query()}
          placeholder={t(msg("Find in document"))}
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            const editor = props.editor()
            if (editor) clearDocumentEditorSearch(editor)
            setNotice("")
          }}
          onKeyDown={(event) => {
            if (event.isComposing) return
            if (event.key === "Enter") {
              event.preventDefault()
              next(event.shiftKey ? -1 : 1)
            }
          }}
        />
        <button
          type="button"
          aria-label={t(msg("Previous match"))}
          disabled={!matches().length}
          onClick={() => next(-1)}
        >
          <ArrowUp size={18} />
        </button>
        <button
          type="button"
          aria-label={t(msg("Next match"))}
          disabled={!matches().length}
          onClick={() => next(1)}
        >
          <ArrowDown size={18} />
        </button>
        <button
          type="button"
          aria-label={t(msg("Close find"))}
          onClick={props.onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div class="doc-find-meta">
        <span role="status" aria-live="polite">
          {notice() ||
            (query()
              ? selected() >= 0
                ? t(msg("{{current}} of {{count}}"), {
                    current: selected() + 1,
                    count: matches().length,
                  })
                : t(msg("{{count}} matches"), { count: matches().length })
              : "")}
        </span>
        <Show when={props.canEdit}>
          <button
            type="button"
            aria-expanded={replaceOpen() ? "true" : "false"}
            onClick={() => setReplaceOpen(!replaceOpen())}
          >
            {t(msg("Find and replace"))}
          </button>
        </Show>
      </div>
      <Show when={replaceOpen() && props.canEdit}>
        <label class="sr-only" for={`${id}-replacement`}>
          {t(msg("Replace with"))}
        </label>
        <input
          id={`${id}-replacement`}
          value={replacement()}
          placeholder={t(msg("Replace with"))}
          onInput={(event) => setReplacement(event.currentTarget.value)}
        />
        <div class="doc-find-actions">
          <button
            type="button"
            disabled={!matches().length}
            onClick={() => {
              const editor = props.editor()
              if (
                editor &&
                replaceDocumentEditorMatch(editor, query(), replacement())
              ) {
                next(1)
                setNotice(t(msg("Replaced one match")))
              }
            }}
          >
            {t(msg("Replace"))}
          </button>
          <button
            type="button"
            disabled={!matches().length}
            onClick={() => {
              const editor = props.editor()
              if (editor) {
                const count = replaceAllDocumentEditorMatches(
                  editor,
                  query(),
                  replacement()
                )
                setNotice(
                  count === 1
                    ? t(msg("Replaced one match"))
                    : t(msg("Replaced {{count}} matches"), { count })
                )
              }
            }}
          >
            {t(msg("Replace all"))}
          </button>
        </div>
      </Show>
    </section>
  )
}
