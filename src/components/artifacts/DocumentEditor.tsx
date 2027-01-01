import type { Editor } from "@tiptap/core"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { Search } from "lucide-solid"
import { msg, useT } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useDesktopAppLink } from "@/hooks/useDesktopAppLink"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import {
  type ArtifactImageURLLoader,
  type ArtifactImageURLResolver,
  MarkdownWysiwygEditor,
} from "./MarkdownWysiwygEditor"
import DocumentEditorToolbar from "./DocumentEditorToolbar"
import DocumentEditorFind from "./DocumentEditorFind"
import DocumentEditorViewMenu from "./DocumentEditorViewMenu"
import {
  createDocumentEditor,
  hydrateDocumentEditorImages,
  replaceDocumentEditorContent,
} from "./documentEditorEngine"
import {
  createDocumentAssistantEditorBridge,
  type DocumentAssistantEditorBridge,
} from "./documentAssistantEditor"
import "./DocumentEditor.css"

/** The editor owns selection and undo. The preview continues to own drafts,
 * permissions, conflict resolution and the explicit save operation. */
export default function DocumentEditor(props: {
  content: string
  setContent: (value: string) => void
  onSave: () => void | Promise<void>
  restoreToken: number
  imageHydrationToken: number
  canEdit: boolean
  showToolbar: boolean
  resolveArtifactImageURL?: ArtifactImageURLResolver
  loadArtifactImageURL?: ArtifactImageURLLoader
  onAssistantBridge?: (
    bridge: DocumentAssistantEditorBridge | undefined
  ) => void
  /** Reports whether the page can only show this content, not edit it. */
  onSourceOnlyChange?: (sourceOnly: boolean) => void
  /** Opens the file source for editing. Leave it out for someone who can't
   * edit the file: they get no note about how to edit it. */
  onEditSource?: () => void
}) {
  const t = useT()
  const { viewArtifact } = useArtifactViewer()
  const followDesktopLink = useDesktopAppLink()
  const { viewMemory } = useMemoryViewer()
  const { viewSubjectById } = useSubjectViewer()
  const [editor, setEditor] = createSignal<Editor>()
  const [revision, setRevision] = createSignal(0)
  const [words, setWords] = createSignal(0)
  const [zoom, setZoom] = createSignal(100)
  const [darkPage, setDarkPage] = createSignal(false)
  const [wide, setWide] = createSignal(false)
  const [findOpen, setFindOpen] = createSignal(false)
  const [incompatible, setIncompatible] = createSignal(false)
  let canvas: HTMLDivElement | undefined
  let lastContent = untrack(() => props.content)
  let appliedRestoreToken = untrack(() => props.restoreToken)

  const openFind = () => {
    setFindOpen(true)
    queueMicrotask(() =>
      canvas
        ?.closest(".document-editor")
        ?.querySelector<HTMLInputElement>(".doc-search-panel input")
        ?.focus({ preventScroll: true })
    )
  }

  const countWords = (instance: Editor) => {
    const text = instance.state.doc.textBetween(
      0,
      instance.state.doc.content.size,
      " "
    )
    setWords(
      typeof Intl.Segmenter === "function"
        ? Array.from(
            new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)
          ).filter((part) => part.isWordLike).length
        : (text.match(/\S+/g)?.length ?? 0)
    )
  }
  const canEdit = createMemo(() => props.canEdit)
  let disposed = false
  const initialize = () => {
    if (!canvas || disposed) return
    props.onAssistantBridge?.(undefined)
    editor()?.destroy()
    setEditor(undefined)
    try {
      const instance = createDocumentEditor({
        element: canvas,
        markdown: props.content,
        editable: canEdit(),
        resolveArtifactImageURL: props.resolveArtifactImageURL,
        loadArtifactImageURL: props.loadArtifactImageURL,
        onUpdate: (markdown, current) => {
          lastContent = markdown
          props.setContent(markdown)
          countWords(current)
          setRevision((value) => value + 1)
        },
        onSelectionUpdate: () => setRevision((value) => value + 1),
        onSave: () => (props.canEdit ? props.onSave() : undefined),
      })
      setEditor(instance)
      props.onSourceOnlyChange?.(false)
      props.onAssistantBridge?.(createDocumentAssistantEditorBridge(instance))
      countWords(instance)
      lastContent = props.content
      appliedRestoreToken = props.restoreToken
    } catch {
      // Never silently normalize content that this editor cannot represent.
      // Source mode remains available through the preview's existing control.
      setIncompatible(true)
      props.onSourceOnlyChange?.(true)
    }
  }
  onSettled(initialize)
  const handleFindShortcut = (
    event: KeyboardEvent & { currentTarget: HTMLDivElement }
  ) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey === event.ctrlKey ||
      event.key.toLowerCase() !== "f" ||
      !editor() ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    ) {
      return
    }
    event.preventDefault()
    openFind()
  }
  onCleanup(() => {
    disposed = true
    props.onAssistantBridge?.(undefined)
    editor()?.destroy()
  })
  createEffect(
    () => [props.content, props.restoreToken] as const,
    ([content, restoreToken]) => {
      if (content === lastContent && restoreToken === appliedRestoreToken)
        return
      if (incompatible()) {
        setIncompatible(false)
        queueMicrotask(initialize)
        return
      }
      const instance = editor()
      if (!instance) return
      try {
        replaceDocumentEditorContent(instance, content)
        lastContent = content
        appliedRestoreToken = restoreToken
        countWords(instance)
        setRevision((value) => value + 1)
      } catch {
        props.onAssistantBridge?.(undefined)
        instance.destroy()
        setEditor(undefined)
        setIncompatible(true)
        props.onSourceOnlyChange?.(true)
      }
    }
  )
  createEffect(
    () => [editor(), props.canEdit] as const,
    ([instance, canEdit]) => {
      if (!instance || instance.isDestroyed) return
      instance.setEditable(canEdit, false)
      instance.view.dom.setAttribute("aria-readonly", String(!canEdit))
      instance.view.dom.setAttribute("tabindex", "0")
    }
  )
  createEffect(
    () => props.imageHydrationToken,
    (_, previous) => {
      if (previous === undefined) return
      const instance = editor()
      if (instance)
        hydrateDocumentEditorImages(
          instance,
          props.resolveArtifactImageURL,
          props.loadArtifactImageURL
        )
    }
  )

  return (
    <div
      class={[
        "document-editor doc-editor",
        { "doc-dark-page": darkPage(), "doc-wide": wide() },
      ]}
      style={{ "--doc-zoom": `${zoom()}%` }}
      onKeyDown={handleFindShortcut}
    >
      <Show
        when={!incompatible()}
        fallback={
          <>
            <Show when={props.onEditSource}>
              <div class="doc-compatibility">
                <p role="status">
                  {t(
                    msg(
                      "This document can't be edited here without losing some of its formatting. Edit the file source instead."
                    )
                  )}
                </p>
                <button
                  type="button"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat)
                      event.preventDefault()
                  }}
                  onClick={() => props.onEditSource?.()}
                >
                  {t(msg("Show file source"))}
                </button>
              </div>
            </Show>
            <MarkdownWysiwygEditor
              {...props}
              ariaLabel={t(msg("Document content"))}
              canEdit={false}
              showToolbar={false}
              documentLayout
            />
          </>
        }
      >
        <Show
          when={props.showToolbar}
          fallback={
            <div
              class="doc-toolbar doc-reading-toolbar"
              role="toolbar"
              aria-label={t(msg("Document tools"))}
            >
              <button type="button" class="doc-menu-trigger" onClick={openFind}>
                <Search size={18} aria-hidden="true" />
                {t(msg("Find"))}
              </button>
              <label class="doc-reading-zoom">
                <span class="sr-only">{t(msg("Document zoom"))}</span>
                <select
                  value={zoom()}
                  onChange={(event) =>
                    setZoom(Number(event.currentTarget.value))
                  }
                >
                  <option value="75">75%</option>
                  <option value="100">100%</option>
                  <option value="125">125%</option>
                  <option value="150">150%</option>
                </select>
              </label>
              <DocumentEditorViewMenu
                darkPage={darkPage()}
                onDarkPage={setDarkPage}
                wide={wide()}
                onWide={setWide}
                words={words()}
              />
            </div>
          }
        >
          <DocumentEditorToolbar
            editor={editor}
            revision={revision}
            canEdit={props.canEdit}
            zoom={zoom}
            onZoom={setZoom}
            onFind={openFind}
            viewSlot={
              <DocumentEditorViewMenu
                darkPage={darkPage()}
                onDarkPage={setDarkPage}
                wide={wide()}
                onWide={setWide}
                words={words()}
              />
            }
          />
        </Show>
        <Show when={findOpen()}>
          <DocumentEditorFind
            editor={editor}
            revision={revision}
            canEdit={props.canEdit}
            onClose={() => {
              setFindOpen(false)
              const instance = editor()
              if (instance?.isEditable)
                instance.commands.focus(undefined, { scrollIntoView: false })
              else instance?.view.dom.focus({ preventScroll: true })
            }}
          />
        </Show>
        <div
          ref={(element) => {
            canvas = element
          }}
          class="document-content-scroll doc-canvas"
          onClick={(event) => {
            if (!canEdit() && followDesktopLink(event)) return
            const target =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>("[data-ditto-kind]")
                : null
            const id = target?.dataset.dittoId
            if (!id) return
            event.preventDefault()
            event.stopPropagation()
            if (target.dataset.dittoKind === "artifact")
              viewArtifact(id, target.dataset.agentid)
            else if (target.dataset.dittoKind === "memory") void viewMemory(id)
            else if (target.dataset.dittoKind === "subject")
              void viewSubjectById(id)
          }}
        />
      </Show>
    </div>
  )
}
