import { Editor, type JSONContent } from "@tiptap/core"
import { Paragraph } from "@tiptap/extension-paragraph"
import { newlineInCode, splitBlockKeepMarks } from "@tiptap/pm/commands"
import { Fragment, type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import { pictureRepeatsText } from "@/lib/clipboardFiles"
import { isDesktopApp } from "@/lib/platform"
import StarterKit from "@tiptap/starter-kit"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  onSettled,
  Show,
  untrack,
} from "solid-js"

import type { ComposerTextElement } from "@/lib/chat/composerField"
import {
  convertCodeFenceOnEnter,
  exitCodeBlockOnClosingFence,
  exitCodeBlockOnTrailingBlankLines,
  indentCodeBlock,
  indentedNewlineInCodeBlock,
  selectionInOneCodeBlock,
} from "@/lib/chat/tiptap/composerCodeBlock"
import {
  collapseShownMarkdownSource,
  ComposerMarkdownSourceExtension,
  PASTE_META_KEY,
} from "@/lib/chat/tiptap/composerMarkdownSource"
import {
  ComposerMentionsDecorationExtension,
  composerMentionsKey,
} from "@/lib/chat/tiptap/composerMentionsPlugin"
import { MARKDOWN_SOURCE_MARK } from "@/lib/chat/tiptap/composerRichText"
import {
  buildDocJson,
  buildTiptapContent,
  ComposerBlockExtensions,
  ComposerBoldExtension,
  ComposerCodeBlockExtension,
  ComposerCodeExtension,
  ComposerItalicExtension,
  ComposerListExtensions,
  ComposerStrikeExtension,
  ComposerTaskItemExtension,
  ComposerTaskListExtension,
  flatToMarkdown,
  flatToPm,
  hasAncestor,
  indentListItem,
  isInCodeBlock,
  listItemTypeAt,
  markdownToFlat,
  pmToFlat,
  serializeEditorDoc,
  serializeSelection,
  splitOrLiftListItem,
  stepCaretAcrossStyledEdge,
  surroundSelectionWithMark,
} from "@/lib/chat/tiptap/composerRichTextDoc"
import type { ComposerContextMention } from "@/lib/contextMentions"
import { findMemoryLinks } from "@/lib/memoryLinks"
import { cn } from "@/lib/utils"
import { isComposingKey } from "@/lib/isComposingKey"

const SURROUND_CLOSE: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "'": "'",
  '"': '"',
  "“": "”",
  "`": "`",
  "<": ">",
  "«": "»",
  "*": "*",
  _: "_",
}

function isEmptyParagraphDoc(doc: ProseMirrorNode) {
  return (
    doc.childCount === 1 &&
    doc.firstChild?.type.name === "paragraph" &&
    doc.firstChild.content.size === 0
  )
}

function createComposerExtensions() {
  return [
    StarterKit.configure({
      blockquote: false,
      bulletList: false,
      codeBlock: false,
      heading: false,
      horizontalRule: false,
      listItem: false,
      link: false,
      orderedList: false,
      underline: false,
      dropcursor: false,
      gapcursor: false,
      trailingNode: false,
      code: false,
      listKeymap: false,
      italic: false,
      bold: false,
      strike: false,
      paragraph: false,
    }),
    Paragraph.extend({ selectable: false }),
    ComposerMentionsDecorationExtension,
    ComposerMarkdownSourceExtension,
    ComposerItalicExtension,
    ComposerBoldExtension,
    ComposerStrikeExtension,
    ComposerCodeExtension,
    ComposerCodeBlockExtension,
    ...ComposerBlockExtensions,
    ...ComposerListExtensions,
    ComposerTaskListExtension,
    ComposerTaskItemExtension,
  ]
}

const RICH_EXTENSIONS = createComposerExtensions()

export interface ComposerRichEditorProps {
  ref?: (element: ComposerTextElement) => void
  "data-testid"?: string
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
  autofocus?: boolean
  mentions?: readonly ComposerContextMention[]
  mentionActive?: boolean
  enterKeyBehavior?: "send" | "newline"
  isMobile?: boolean
  /** Pasted text at or above this character length falls through to SendMessage's `.md` attachment handler. */
  maxInlinePasteLength?: number
  /** When true, pastes containing Ditto memory links are delegated to SendMessage's form `onPaste`. */
  memoryReferencesEnabled?: boolean
  /**
   * Feature flag: skip redundant per-keystroke DOM attribute writes, ProseMirror
   * mention-meta dispatches, and repeated serializeEditorDoc walks when values
   * have not changed. Defaults to false.
   */
  optimizePropSync?: boolean
  class?: string
  style?: Record<string, string | number | undefined>
  "aria-busy"?: "true" | undefined
  "aria-label"?: string
  "aria-keyshortcuts"?: string
  "aria-autocomplete"?: "list" | "none" | "inline" | "both"
  "aria-controls"?: string
  "aria-expanded"?: "true" | "false"
  "aria-activedescendant"?: string
  "aria-describedby"?: string
  "data-has-composer-mentions"?: string
  "data-has-prompt-suggestion"?: string
  onKeyDown?: (event: KeyboardEvent) => void
  onKeyUp?: (
    event: KeyboardEvent & { currentTarget: ComposerTextElement }
  ) => void
  onSelect?: (event: Event & { currentTarget: ComposerTextElement }) => void
  onCompositionEnd?: (
    event: CompositionEvent & { currentTarget: ComposerTextElement }
  ) => void
  onInput?: (event: InputEvent & { currentTarget: ComposerTextElement }) => void
  onScroll?: (event: Event & { currentTarget: ComposerTextElement }) => void
  onFocus?: (event: FocusEvent & { currentTarget: ComposerTextElement }) => void
  onBlur?: (event: FocusEvent & { currentTarget: ComposerTextElement }) => void
  onMouseDown?: (event: MouseEvent) => void
  onTouchStart?: (event: TouchEvent) => void
}

function makeSyntheticTargetEvent<T extends Event>(
  event: T,
  target: ComposerTextElement
): T & { currentTarget: ComposerTextElement } {
  return new Proxy(event, {
    get(obj, prop) {
      if (prop === "currentTarget") return target
      // Native FocusEvent and InputEvent getters require the event itself
      // as their receiver. A proxy fails the browser's brand check.
      const val = Reflect.get(obj, prop, obj)
      return typeof val === "function" ? val.bind(obj) : val
    },
  }) as T & { currentTarget: ComposerTextElement }
}

/**
 * Notion / T3-style TipTap rich-text composer for Ditto chat.
 *
 * Mounts ProseMirror directly in SolidJS (no React runtime) and bridges
 * `.value`, `.selectionStart`, `.selectionEnd`, and `.setSelectionRange` onto
 * the editor DOM element so `SendMessage`, `composerField`, mentions, and
 * prompt suggestions continue operating on pure Markdown strings.
 */
export function ComposerRichEditor(props: ComposerRichEditorProps) {
  let hostEl: HTMLDivElement | undefined
  let editor: Editor | undefined
  let bridgedEl: ComposerTextElement | undefined
  let applyingControlled = false
  let disposed = false
  let lastSerializedDoc: ProseMirrorNode | undefined
  let lastSerializedMap: ReturnType<typeof serializeEditorDoc> | undefined
  let lastAppliedProps: ReturnType<typeof editorPropsMemo> | undefined
  let lastDispatchedMentions: readonly ComposerContextMention[] | undefined
  const [editorReady, setEditorReady] = createSignal(false)
  const [isEmpty, setIsEmpty] = createSignal(true)

  // Eagerly capture all reactive props in component scope (SolidJS 2.0 forbids
  // initializing lazy prop memos for the first time inside onSettled/effects).
  const labelId = createUniqueId()
  const hasLabel = createMemo(() => Boolean(props["aria-label"]))
  const editorPropsMemo = createMemo(() => ({
    testId: props["data-testid"] ?? "chat-composer-textarea",
    editable: !props.disabled && !props.readonly,
    disabled: Boolean(props.disabled),
    readonly: Boolean(props.readonly),
    autofocus: Boolean(props.autofocus),
    mentionActive: Boolean(props.mentionActive),
    enterKeyBehavior: props.enterKeyBehavior ?? "send",
    isMobile: Boolean(props.isMobile),
    maxInlinePasteLength: props.maxInlinePasteLength,
    memoryReferencesEnabled: Boolean(props.memoryReferencesEnabled),
    optimizePropSync: Boolean(props.optimizePropSync),
    mentions: props.mentions ?? [],
    className: props.class,
    style: props.style,
    hasLabel: hasLabel(),
    ariaBusy: props["aria-busy"],
    ariaKeyshortcuts: props["aria-keyshortcuts"],
    ariaAutocomplete: props["aria-autocomplete"],
    ariaControls: props["aria-controls"],
    ariaExpanded: props["aria-expanded"],
    ariaActivedescendant: props["aria-activedescendant"],
    ariaDescribedby: props["aria-describedby"],
    hasMentions: props["data-has-composer-mentions"],
    hasSuggestion: props["data-has-prompt-suggestion"],
  }))
  const readProps = () => untrack(editorPropsMemo)

  const getSerializedDoc = (doc: ProseMirrorNode) => {
    if (readProps().optimizePropSync) {
      if (lastSerializedDoc === doc && lastSerializedMap) {
        return lastSerializedMap
      }
      const map = serializeEditorDoc(doc)
      lastSerializedDoc = doc
      lastSerializedMap = map
      return map
    }
    return serializeEditorDoc(doc)
  }

  const readMarkdown = (): string => {
    if (!editor || editor.isDestroyed) return ""
    return getSerializedDoc(editor.state.doc).value
  }

  const readSelectionOffsets = (): { start: number; end: number } => {
    if (!editor || editor.isDestroyed) return { start: 0, end: 0 }
    const map = getSerializedDoc(editor.state.doc)
    const { from, to } = editor.state.selection
    const start = Math.max(
      0,
      Math.min(map.value.length, flatToMarkdown(map, pmToFlat(map, from)))
    )
    const end = Math.max(
      0,
      Math.min(map.value.length, flatToMarkdown(map, pmToFlat(map, to)))
    )
    return start <= end ? { start, end } : { start: end, end: start }
  }

  const writeMarkdown = (nextValue: string): void => {
    if (!editor || editor.isDestroyed) return
    const current = readMarkdown()
    if (current === nextValue) {
      setIsEmpty(nextValue.length === 0)
      return
    }
    applyingControlled = true
    try {
      const json = buildDocJson(nextValue, {
        styling: true,
        underscoreEmphasis: false,
      }) as JSONContent
      editor.commands.setContent(json, { emitUpdate: false })
      setIsEmpty(nextValue.length === 0)
      const mentions = readProps().mentions
      if (mentions.length > 0 && !editor.isDestroyed) {
        editor.view.dispatch(
          editor.state.tr
            .setMeta(composerMentionsKey, mentions)
            .setMeta("addToHistory", false)
        )
      }
    } finally {
      applyingControlled = false
    }
  }

  const setMarkdownSelection = (start: number, end: number): void => {
    if (!editor || editor.isDestroyed) return
    const map = serializeEditorDoc(editor.state.doc)
    const clampedStart = Math.max(0, Math.min(map.value.length, start))
    const clampedEnd = Math.max(clampedStart, Math.min(map.value.length, end))
    const fromPm = Math.max(
      1,
      Math.min(
        editor.state.doc.content.size,
        flatToPm(map, markdownToFlat(map, clampedStart))
      )
    )
    const toPm = Math.max(
      fromPm,
      Math.min(
        editor.state.doc.content.size,
        flatToPm(map, markdownToFlat(map, clampedEnd))
      )
    )
    try {
      editor.view.dispatch(
        editor.state.tr
          .setSelection(TextSelection.create(editor.state.doc, fromPm, toPm))
          .scrollIntoView()
      )
    } catch {
      // Ignore out-of-range positions on rapid state transitions.
    }
  }

  const applyDomAttributes = (
    dom: HTMLElement,
    p: ReturnType<typeof editorPropsMemo>
  ) => {
    dom.setAttribute("data-testid", p.testId)
    dom.setAttribute("data-composer-rich-text", "true")
    dom.setAttribute("role", "textbox")
    dom.setAttribute("aria-multiline", "true")
    dom.className = cn("ProseMirror composer-tiptap", p.className)

    const setOrRemove = (attr: string, val: string | undefined) => {
      if (val !== undefined) dom.setAttribute(attr, val)
      else dom.removeAttribute(attr)
    }
    setOrRemove("aria-labelledby", p.hasLabel ? labelId : undefined)
    setOrRemove("aria-busy", p.ariaBusy)
    setOrRemove("aria-keyshortcuts", p.ariaKeyshortcuts)
    setOrRemove("aria-autocomplete", p.ariaAutocomplete)
    setOrRemove("aria-controls", p.ariaControls)
    setOrRemove("aria-expanded", p.ariaExpanded)
    setOrRemove("aria-activedescendant", p.ariaActivedescendant)
    setOrRemove("aria-describedby", p.ariaDescribedby)
    setOrRemove("aria-readonly", p.readonly ? "true" : undefined)
    setOrRemove("data-has-composer-mentions", p.hasMentions)
    setOrRemove("data-has-prompt-suggestion", p.hasSuggestion)
    if (p.style) {
      for (const [k, v] of Object.entries(p.style)) {
        if (v === undefined) dom.style.removeProperty(k)
        else dom.style.setProperty(k, String(v))
      }
    }
  }

  const insertPastedMarkdown = (text: string): boolean => {
    if (!editor || editor.isDestroyed || !text) return false
    const view = editor.view
    if (isInCodeBlock(view)) {
      const { from, to } = view.state.selection
      view.dispatch(
        view.state.tr
          .insertText(text, from, to)
          .setMeta(PASTE_META_KEY, true)
          .scrollIntoView()
      )
      return true
    }
    const sourceType = view.state.schema.marks[MARKDOWN_SOURCE_MARK]
    const { from, to, $from } = view.state.selection
    if (sourceType?.isInSet($from.marks()) && !text.includes("\n")) {
      view.dispatch(
        view.state.tr
          .insertText(text, from, to)
          .setMeta(PASTE_META_KEY, true)
          .scrollIntoView()
      )
      return true
    }
    const nested = ["listItem", "taskItem", "blockquote"].some((name) =>
      hasAncestor($from, name)
    )
    const content = buildTiptapContent(text, {
      styling: true,
      blocks: !nested,
      underscoreEmphasis: true,
    })
    editor
      .chain()
      .command(({ tr }) => {
        tr.setMeta(PASTE_META_KEY, true)
        return true
      })
      .command(collapseShownMarkdownSource)
      .command(({ tr, commands }) => {
        const nodes = content.map((json) =>
          tr.doc.type.schema.nodeFromJSON(json)
        )
        if (nodes.length === 1 && nodes[0]?.type.name === "paragraph") {
          const inline = nodes[0].content
          tr.replaceSelection(new Slice(inline, 0, 0))
          return true
        }
        if (nodes.length < 2 || !nodes.every((node) => node.isBlock)) {
          return commands.insertContent(content as JSONContent[])
        }
        const open = (node: ProseMirrorNode) =>
          node.type.name === "paragraph" ? 1 : 0
        tr.replaceSelection(
          new Slice(Fragment.from(nodes), open(nodes[0]!), open(nodes.at(-1)!))
        )
        return true
      })
      .command(({ tr }) => {
        const { selection } = tr
        if (!(selection instanceof NodeSelection) || !selection.node.isBlock) {
          return true
        }
        if (!tr.doc.resolve(selection.to).nodeAfter?.isTextblock) {
          tr.insert(selection.to, tr.doc.type.schema.nodes.paragraph!.create())
        }
        tr.setSelection(TextSelection.create(tr.doc, selection.to + 1))
        return true
      })
      .scrollIntoView()
      .run()
    return true
  }

  const splitLine = (instance: Editor, inList: boolean) => {
    if (inList && splitOrLiftListItem(instance, collapseShownMarkdownSource)) {
      return true
    }
    return instance
      .chain()
      .command(collapseShownMarkdownSource)
      .command(({ state, dispatch }) => splitBlockKeepMarks(state, dispatch))
      .scrollIntoView()
      .run()
  }

  onSettled(() => {
    if (!hostEl || disposed) return

    const initialProps = readProps()
    const instance = new Editor({
      element: hostEl,
      extensions: RICH_EXTENSIONS,
      content: buildDocJson("", { styling: true, underscoreEmphasis: false }),
      editable: initialProps.editable,
      enablePasteRules: false,
      editorProps: {
        handleKeyDown: (view, event) => {
          if (isComposingKey(event)) {
            return false
          }

          const currentProps = readProps()

          // Shift+Enter still belongs to the editor's normal line splitting.
          const lineBreak =
            event.key === "Enter" &&
            event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          if (
            currentProps.mentionActive &&
            !lineBreak &&
            ["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(
              event.key
            )
          ) {
            props.onKeyDown?.(event)
            return event.defaultPrevented
          }

          // Styled edge caret stops on horizontal arrow keys
          if (
            ["ArrowLeft", "ArrowRight"].includes(event.key) &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            view.state.selection.empty
          ) {
            const direction = event.key === "ArrowLeft" ? -1 : 1
            const step = stepCaretAcrossStyledEdge(view.state, direction)
            if (step) {
              event.preventDefault()
              event.stopPropagation()
              view.dispatch(step)
              return true
            }
          }

          // Explicit formatting shortcuts for lists (Cmd/Ctrl+Shift+8 / 7)
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            !event.altKey
          ) {
            if (event.key === "8" || event.key === "*") {
              event.preventDefault()
              instance.chain().focus().toggleBulletList().run()
              return true
            }
            if (event.key === "7" || event.key === "&") {
              event.preventDefault()
              instance.chain().focus().toggleOrderedList().run()
              return true
            }
          }

          // Tab / Shift+Tab inside code blocks or list items
          if (
            event.key === "Tab" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            if (selectionInOneCodeBlock(view.state)) {
              event.preventDefault()
              event.stopPropagation()
              return indentCodeBlock(
                view.state,
                event.shiftKey ? "out" : "in",
                (tr) => view.dispatch(tr)
              )
            }
            if (listItemTypeAt(view.state.selection.$from) !== null) {
              // A suggestion on screen offers Tab; otherwise Tab indents.
              if (!event.shiftKey && currentProps.hasSuggestion === "true") {
                props.onKeyDown?.(event)
                if (event.defaultPrevented) return true
              }
              event.preventDefault()
              event.stopPropagation()
              return indentListItem(instance, event.shiftKey ? "out" : "in")
            }
            props.onKeyDown?.(event)
            return event.defaultPrevented
          }

          // Enter handling: code fence, code block newline/exit, list continuation/exit, quote exit, or submit
          if (
            event.key === "Enter" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            if (selectionInOneCodeBlock(view.state)) {
              event.preventDefault()
              event.stopPropagation()
              const dispatch = (tr: typeof view.state.tr) =>
                view.dispatch(tr.scrollIntoView())
              return (
                exitCodeBlockOnClosingFence(view.state, dispatch) ||
                exitCodeBlockOnTrailingBlankLines(view) ||
                indentedNewlineInCodeBlock(view.state, dispatch) ||
                newlineInCode(view.state, dispatch)
              )
            }

            if (
              convertCodeFenceOnEnter(view.state, (tr) => view.dispatch(tr))
            ) {
              event.preventDefault()
              event.stopPropagation()
              return true
            }

            const { $from } = view.state.selection
            const inList = listItemTypeAt($from) !== null
            const emptyBlock = $from.parent.content.size === 0
            const inQuote = hasAncestor($from, "blockquote")
            const wantsNewline =
              event.shiftKey ||
              currentProps.enterKeyBehavior === "newline" ||
              currentProps.isMobile

            // Never submit on an empty list item or empty blockquote line — lift out cleanly.
            if (emptyBlock && inList) {
              event.preventDefault()
              event.stopPropagation()
              return splitOrLiftListItem(instance, collapseShownMarkdownSource)
            }
            if (emptyBlock && inQuote && instance.commands.lift("blockquote")) {
              event.preventDefault()
              event.stopPropagation()
              return true
            }

            if (wantsNewline) {
              event.preventDefault()
              event.stopPropagation()
              return splitLine(instance, inList)
            }

            // Plain Enter in send mode: collapse revealed markers before SendMessage reads `.value` & submits.
            instance.chain().command(collapseShownMarkdownSource).run()
            props.onKeyDown?.(event)
            return event.defaultPrevented
          }

          // Delegate remaining keys (Escape, ArrowUp edit-last, Backspace mention removal, Cmd+Enter, etc.)
          props.onKeyDown?.(event)
          // Avoid the native DOM write and subsequent ProseMirror reparse for
          // the initial desktop trigger. Keep history and onUpdate on the same
          // transaction path as other editor commands.
          if (
            event.key === "@" &&
            event.cancelable &&
            !event.defaultPrevented &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            isDesktopApp() &&
            currentProps.editable &&
            view.editable &&
            !view.composing &&
            view.state.selection instanceof TextSelection &&
            view.state.selection.empty &&
            isEmptyParagraphDoc(view.state.doc)
          ) {
            event.preventDefault()
            view.dispatch(view.state.tr.insertText("@"))
            return true
          }
          return event.defaultPrevented
        },
        handleTextInput: (view, from, to, text) => {
          if (view.composing || text.length !== 1) return false
          const closer = SURROUND_CLOSE[text]
          const { selection } = view.state
          if (
            !closer ||
            !(selection instanceof TextSelection) ||
            selection.empty ||
            selection.from !== from ||
            selection.to !== to
          ) {
            return false
          }
          let touchesSpecial = false
          view.state.doc.nodesBetween(from, to, (node) => {
            if (
              (node.isAtom && node.isInline && !node.isText) ||
              (node.isText &&
                node.marks.some(
                  (mark) => mark.type.name !== MARKDOWN_SOURCE_MARK
                ))
            ) {
              touchesSpecial = true
              return false
            }
            return true
          })
          if (touchesSpecial) return false
          const markTr = surroundSelectionWithMark(view.state, from, to, text)
          if (markTr) {
            view.dispatch(markTr)
            return true
          }
          const tr = view.state.tr.insertText(closer, to).insertText(text, from)
          tr.setSelection(
            TextSelection.create(tr.doc, from + text.length, to + text.length)
          )
          view.dispatch(tr)
          return true
        },
        handlePaste: (_view, event) => {
          const clipboard = event.clipboardData
          if (!clipboard) return false
          // Delegate to SendMessage's form onPaste, preventing ProseMirror from
          // also inserting while still allowing the event to bubble to the form.
          const delegate = () => {
            event.preventDefault()
            return true
          }
          if (
            ((clipboard.files && clipboard.files.length > 0) ||
              Array.from(clipboard.items ?? []).some(
                (item) => item.kind === "file"
              )) &&
            !pictureRepeatsText(clipboard)
          ) {
            return delegate()
          }
          const plain = clipboard.getData?.("text/plain") ?? ""
          if (!plain) return false
          const currentProps = readProps()
          if (
            currentProps.memoryReferencesEnabled &&
            findMemoryLinks(plain).length > 0
          ) {
            return delegate()
          }
          const maxLen = currentProps.maxInlinePasteLength
          if (maxLen && plain.trim().length > 0) {
            const { start, end } = readSelectionOffsets()
            const nextLength =
              readMarkdown().length - (end - start) + plain.length
            if (plain.length >= maxLen || nextLength >= maxLen) {
              return delegate()
            }
          }
          if (insertPastedMarkdown(plain)) {
            event.preventDefault()
            return true
          }
          return false
        },
        handleDOMEvents: {
          // Native focus already places the caret at the only valid position.
          // Skip ProseMirror hit testing without cancelling the browser event.
          mousedown: (view, event) => {
            const { doc } = view.state
            return (
              isDesktopApp() &&
              view.editable &&
              !view.composing &&
              event.button === 0 &&
              event.detail === 1 &&
              !event.shiftKey &&
              !event.altKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              isEmptyParagraphDoc(doc)
            )
          },
          copy: (view, event) => {
            const { from, to, empty } = view.state.selection
            if (empty || !event.clipboardData) return false
            const md = serializeSelection(view.state.doc, from, to)
            event.clipboardData.setData("text/plain", md)
            event.preventDefault()
            return true
          },
          cut: (view, event) => {
            const { from, to, empty } = view.state.selection
            if (empty || !event.clipboardData) return false
            const md = serializeSelection(view.state.doc, from, to)
            event.clipboardData.setData("text/plain", md)
            view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
            event.preventDefault()
            return true
          },
        },
      },
      onUpdate: () => {
        const md = readMarkdown()
        setIsEmpty(md.length === 0)
        if (applyingControlled || !bridgedEl) return
        const inputEvent = new Event("input", {
          bubbles: true,
        }) as InputEvent
        props.onInput?.(makeSyntheticTargetEvent(inputEvent, bridgedEl))
      },
      onSelectionUpdate: () => {
        if (applyingControlled || !bridgedEl) return
        const selectEvent = new Event("select", { bubbles: true })
        props.onSelect?.(makeSyntheticTargetEvent(selectEvent, bridgedEl))
      },
    })

    editor = instance
    const dom = instance.view.dom as ComposerTextElement
    bridgedEl = dom

    Object.defineProperties(dom, {
      value: {
        configurable: true,
        get: () => readMarkdown(),
        set: (next: string) => {
          writeMarkdown(typeof next === "string" ? next : "")
        },
      },
      disabled: {
        configurable: true,
        get: () => readProps().disabled,
      },
      selectionStart: {
        configurable: true,
        get: () => readSelectionOffsets().start,
      },
      selectionEnd: {
        configurable: true,
        get: () => readSelectionOffsets().end,
      },
      insertLineBreak: {
        configurable: true,
        value: () => {
          const { view } = instance
          if (!view.editable || view.composing) return
          if (selectionInOneCodeBlock(view.state)) {
            newlineInCode(view.state, (tr) =>
              view.dispatch(tr.scrollIntoView())
            )
            return
          }
          splitLine(
            instance,
            listItemTypeAt(view.state.selection.$from) !== null
          )
        },
      },
      setSelectionRange: {
        configurable: true,
        value: (start: number, end: number) => setMarkdownSelection(start, end),
      },
    })

    applyDomAttributes(dom, initialProps)

    const onKeyUp = (e: KeyboardEvent) =>
      props.onKeyUp?.(makeSyntheticTargetEvent(e, dom))
    const onCompEnd = (e: CompositionEvent) =>
      props.onCompositionEnd?.(makeSyntheticTargetEvent(e, dom))
    const onScroll = (e: Event) =>
      props.onScroll?.(makeSyntheticTargetEvent(e, dom))
    const onFocus = (e: FocusEvent) =>
      props.onFocus?.(makeSyntheticTargetEvent(e, dom))
    const onBlur = (e: FocusEvent) =>
      props.onBlur?.(makeSyntheticTargetEvent(e, dom))
    const onMouseDown = (e: MouseEvent) => props.onMouseDown?.(e)
    const onTouchStart = (e: TouchEvent) => props.onTouchStart?.(e)

    dom.addEventListener("keyup", onKeyUp)
    dom.addEventListener("compositionend", onCompEnd)
    dom.addEventListener("scroll", onScroll, { passive: true })
    dom.addEventListener("focus", onFocus)
    dom.addEventListener("blur", onBlur)
    dom.addEventListener("mousedown", onMouseDown)
    dom.addEventListener("touchstart", onTouchStart, { passive: true })

    props.ref?.(dom)
    setEditorReady(true)

    if (initialProps.autofocus && initialProps.editable) {
      queueMicrotask(() => {
        if (!disposed && !instance.isDestroyed) {
          dom.focus({ preventScroll: true })
        }
      })
    }

    return () => {
      disposed = true
      setEditorReady(false)
      dom.removeEventListener("keyup", onKeyUp)
      dom.removeEventListener("compositionend", onCompEnd)
      dom.removeEventListener("scroll", onScroll)
      dom.removeEventListener("focus", onFocus)
      dom.removeEventListener("blur", onBlur)
      dom.removeEventListener("mousedown", onMouseDown)
      dom.removeEventListener("touchstart", onTouchStart)
      instance.destroy()
      editor = undefined
      bridgedEl = undefined
      lastSerializedDoc = undefined
      lastSerializedMap = undefined
      lastAppliedProps = undefined
      lastDispatchedMentions = undefined
    }
  })

  const styleObjectsEqual = (
    a: Record<string, string | number | undefined> | undefined,
    b: Record<string, string | number | undefined> | undefined
  ): boolean => {
    if (a === b) return true
    if (!a || !b) return false
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    if (aKeys.length !== bKeys.length) return false
    for (const k of aKeys) {
      if (a[k] !== b[k]) return false
    }
    return true
  }

  const domAttributesEqual = (
    prev: ReturnType<typeof editorPropsMemo> | undefined,
    next: ReturnType<typeof editorPropsMemo>
  ): boolean => {
    if (!prev) return false
    return (
      prev.testId === next.testId &&
      prev.className === next.className &&
      prev.hasLabel === next.hasLabel &&
      prev.ariaBusy === next.ariaBusy &&
      prev.ariaKeyshortcuts === next.ariaKeyshortcuts &&
      prev.ariaAutocomplete === next.ariaAutocomplete &&
      prev.ariaControls === next.ariaControls &&
      prev.ariaExpanded === next.ariaExpanded &&
      prev.ariaActivedescendant === next.ariaActivedescendant &&
      prev.ariaDescribedby === next.ariaDescribedby &&
      prev.readonly === next.readonly &&
      prev.hasMentions === next.hasMentions &&
      prev.hasSuggestion === next.hasSuggestion &&
      styleObjectsEqual(prev.style, next.style)
    )
  }

  const mentionsEqual = (
    prev: readonly ComposerContextMention[] | undefined,
    next: readonly ComposerContextMention[]
  ): boolean => {
    if (prev === next) return true
    if (!prev || prev.length !== next.length) return false
    for (let i = 0; i < prev.length; i += 1) {
      if (prev[i] !== next[i]) return false
    }
    return true
  }

  // Keep attributes, editable state, and mention chip decorations in sync with reactive props.
  createEffect(
    () => ({
      ready: editorReady(),
      next: editorPropsMemo(),
    }),
    ({ ready, next }) => {
      if (!ready || !editor || editor.isDestroyed || !bridgedEl) return
      if (editor.isEditable !== next.editable) {
        editor.setEditable(next.editable, false)
      }
      if (next.optimizePropSync) {
        if (!domAttributesEqual(lastAppliedProps, next)) {
          applyDomAttributes(bridgedEl, next)
          lastAppliedProps = next
        }
        if (!mentionsEqual(lastDispatchedMentions, next.mentions)) {
          lastDispatchedMentions = next.mentions
          editor.view.dispatch(
            editor.state.tr
              .setMeta(composerMentionsKey, next.mentions)
              .setMeta("addToHistory", false)
          )
        }
        return
      }
      applyDomAttributes(bridgedEl, next)
      editor.view.dispatch(
        editor.state.tr
          .setMeta(composerMentionsKey, next.mentions)
          .setMeta("addToHistory", false)
      )
    }
  )

  return (
    <div class="composer-rich-editor-shell">
      {/* Keep the changing name outside ProseMirror. Mutating the editor
          root wakes its selection observer and forces transcript layout. */}
      <span hidden id={labelId}>
        {props["aria-label"]}
      </span>
      <Show when={isEmpty() && Boolean(props.placeholder)}>
        <div
          aria-hidden="true"
          class="composer-rich-editor-placeholder"
          data-testid="composer-rich-editor-placeholder"
        >
          {props.placeholder}
        </div>
      </Show>
      <div
        ref={(el) => {
          hostEl = el
        }}
        class="composer-rich-editor-host"
      />
    </div>
  )
}
