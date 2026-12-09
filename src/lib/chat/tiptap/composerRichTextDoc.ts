import {
  combineTransactionSteps,
  getChangedRanges,
  type Command,
  type Editor,
  InputRule,
  markInputRule,
  mergeAttributes,
  wrappingInputRule,
} from "@tiptap/core"
import { Blockquote } from "@tiptap/extension-blockquote"
import {
  Bold,
  starInputRegex as boldStarInputRegex,
} from "@tiptap/extension-bold"
import { Code } from "@tiptap/extension-code"
import { CodeBlock } from "@tiptap/extension-code-block"
import { Heading } from "@tiptap/extension-heading"
import { HorizontalRule } from "@tiptap/extension-horizontal-rule"
import { Italic, starInputRegex } from "@tiptap/extension-italic"
import {
  BulletList,
  ListItem,
  OrderedList,
  TaskItem,
  TaskList,
} from "@tiptap/extension-list"
import {
  Strike,
  inputRegex as strikeInputRegex,
} from "@tiptap/extension-strike"
import {
  joinBackward,
  joinForward,
  joinTextblockBackward,
  joinTextblockForward,
} from "@tiptap/pm/commands"
import { isHistoryTransaction } from "@tiptap/pm/history"
import {
  Fragment,
  Mark,
  type MarkType,
  type Node as ProseMirrorNode,
  type NodeType,
  type ResolvedPos,
} from "@tiptap/pm/model"
import {
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state"
import { canJoin, findWrapping, ReplaceStep } from "@tiptap/pm/transform"
import type { EditorView } from "@tiptap/pm/view"

import {
  inlineMarkdownUnitMarks,
  MARKDOWN_SOURCE_MARK,
  nextOrderedMarkerText,
  parseInlineMarkdown,
  RICH_TEXT_DELIMITERS,
  type RichTextMark,
} from "./composerRichText"

const MARK_NESTING_ORDER: RichTextMark[] = ["strike", "bold", "italic", "code"]

const MARK_TO_TIPTAP: Record<RichTextMark, string> = {
  bold: "bold",
  italic: "italic",
  strike: "strike",
  code: "code",
}

const TIPTAP_TO_MARK: Record<string, RichTextMark> = {
  bold: "bold",
  italic: "italic",
  strike: "strike",
  code: "code",
}

type CodePair = { from: number; to: number }

const codePairKey = new PluginKey<CodePair[]>("typedBacktickPairs")

function codePairCaretPlugin(type: MarkType) {
  return new Plugin<CodePair[]>({
    key: codePairKey,
    state: {
      init: () => [],
      apply(tr, pairs) {
        const mapped = pairs.flatMap((pair) => {
          const from = tr.mapping.mapResult(pair.from, 1)
          const to = tr.mapping.mapResult(pair.to, -1)
          return from.deleted || to.deleted
            ? []
            : [{ from: from.pos, to: to.pos }]
        })
        const typed =
          (tr.getMeta(codePairKey) as CodePair | undefined) ??
          composedCodePair(tr)
        return typed ? [...mapped, typed] : mapped
      },
    },
    props: {
      handleTextInput(view, from, to, text, insert) {
        if (view.composing || from !== to || text !== "`") return false
        const $from = view.state.doc.resolve(from)
        if (!$from.parent.isTextblock || $from.parent.type.spec.code)
          return false
        if (touchesMarkdownSource(view.state, from, to)) return false
        const before = $from.nodeBefore?.text ?? ""
        if (closesBacktickPair($from)) {
          view.dispatch(
            insert().setMeta(codePairKey, { from: from - 1, to: from + 1 })
          )
          return true
        }
        if (before.endsWith("`")) return false

        const after = $from.parent.textBetween(
          $from.parentOffset,
          $from.parent.content.size,
          "\n",
          "\n"
        )
        const match = /^([^`\n]+)`(?!`)/.exec(after)
        if (!match) return false
        const end = from + match[1]!.length
        let plain = true
        view.state.doc.nodesBetween(from, end + 1, (node) => {
          if (node.isInline && (!node.isText || node.marks.length > 0))
            plain = false
        })
        if (!plain) return false
        const tr = insert()
          .delete(end + 1, end + 2)
          .delete(from, from + 1)
        tr.addMark(from, end, type.create())
        tr.setSelection(TextSelection.create(tr.doc, from))
        tr.addStoredMark(type.create())
        view.dispatch(tr)
        return true
      },
    },
    appendTransaction(transactions, oldState, state) {
      if (
        !state.selection.empty ||
        oldState.selection.from === state.selection.from
      )
        return null
      if (transactions.some((tr) => tr.docChanged)) return null
      const pair = codePairKey
        .getState(state)
        ?.find(({ to }) => to === state.selection.from)
      if (!pair) return null
      const $start = state.doc.resolve(pair.from)
      const $end = state.selection.$from
      if (!$start.sameParent($end) || $start.parent.type.spec.code) return null
      if (
        $start.nodeBefore?.text?.endsWith("`") ||
        $end.nodeAfter?.text?.startsWith("`") ||
        !/^`[^`]+`$/.test(state.doc.textBetween(pair.from, pair.to))
      ) {
        return null
      }
      let plain = true
      state.doc.nodesBetween(pair.from, pair.to, (node) => {
        if (node.isInline && (!node.isText || node.marks.length > 0))
          plain = false
      })
      if (!plain) return null
      const tr = state.tr
        .delete(pair.to - 1, pair.to)
        .delete(pair.from, pair.from + 1)
      tr.addMark(pair.from, pair.to - 2, type.create())
      tr.setSelection(TextSelection.create(tr.doc, pair.to - 2))
      tr.removeStoredMark(type)
      return tr
    },
  })
}

function closesBacktickPair($pos: ResolvedPos): boolean {
  return (
    $pos.parent.isTextblock &&
    !$pos.parent.type.spec.code &&
    /(^|[^`])`$/.test($pos.nodeBefore?.text ?? "") &&
    literalBackticksBefore($pos) % 2 === 1
  )
}

function composedCodePair(tr: Transaction): CodePair | undefined {
  if (tr.getMeta("composition") === undefined || tr.steps.length !== 1) {
    return undefined
  }
  const step = tr.steps[0]
  if (
    !(step instanceof ReplaceStep) ||
    step.from !== step.to ||
    step.slice.size !== 1
  ) {
    return undefined
  }
  if (step.slice.content.firstChild?.text !== "`") {
    return undefined
  }
  if (!closesBacktickPair(tr.before.resolve(step.from))) {
    return undefined
  }
  return { from: step.from - 1, to: step.from + 1 }
}

/**
 * Code mark permitting nested emphasis (e.g. `**`x`**`) and smart backtick pairing.
 */
export const ComposerCodeExtension = Code.extend({
  excludes: "code",
  exitable: false,
  addOptions() {
    return { ...this.parent!(), HTMLAttributes: { dir: "ltr" } }
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), codePairCaretPlugin(this.type)]
  },
  addInputRules() {
    return (this.parent?.() ?? []).map(
      (rule) =>
        new InputRule({
          find: rule.find,
          undoable: rule.undoable,
          handler: (props) => {
            if (
              literalBackticksBefore(
                props.state.doc.resolve(props.range.from)
              ) %
                2 ===
                1 ||
              touchesMarkdownSource(
                props.state,
                props.range.from,
                props.range.to
              )
            ) {
              return null
            }
            return rule.handler(props)
          },
        })
    )
  },
})

function literalBackticksBefore($pos: ResolvedPos): number {
  let count = 0
  $pos.parent.forEach((node, offset) => {
    if (offset >= $pos.parentOffset) return
    if (!node.isText) {
      count = 0
      return
    }
    if (node.marks.some((mark) => mark.type.spec.code)) return
    const text = node.text!.slice(0, $pos.parentOffset - offset)
    for (const [run] of text.matchAll(/`+/g)) {
      if (run.length === 1) count++
    }
  })
  return count
}

function touchesMarkdownSource(
  state: EditorState,
  from: number,
  to: number
): boolean {
  const type = state.schema.marks[MARKDOWN_SOURCE_MARK]
  if (!type) return false
  if (from < to) return state.doc.rangeHasMark(from, to, type)
  const $pos = state.doc.resolve(from)
  return [$pos.nodeBefore, $pos.nodeAfter].some(
    (node) => node && type.isInSet(node.marks)
  )
}

function markInputRuleOutsideCode(find: RegExp, type: MarkType) {
  const rule = markInputRule({ find, type })
  return new InputRule({
    find,
    handler: (props) => {
      const { state, range, match } = props
      const code = state.schema.marks.code
      const content = match[match.length - 1] ?? ""
      const textStart = range.from + match[0].indexOf(content)
      const textEnd = textStart + content.length
      if (touchesMarkdownSource(state, range.from, range.to)) return null
      if (
        code &&
        (state.doc.rangeHasMark(
          range.from + match[0].search(/\S/),
          textStart,
          code
        ) ||
          state.doc.rangeHasMark(textEnd, state.selection.from, code))
      ) {
        return null
      }
      return rule.handler(props)
    },
  })
}

const SURROUND_MARKS: Record<string, string> = {
  "`": "code",
  "*": "italic",
  _: "italic",
}

export function surroundSelectionWithMark(
  state: EditorState,
  from: number,
  to: number,
  marker: string
): Transaction | null {
  const markType = state.schema.marks[SURROUND_MARKS[marker] ?? ""]
  if (!markType || touchesMarkdownSource(state, from, to)) return null
  const $from = state.doc.resolve(from)
  if (
    !$from.sameParent(state.doc.resolve(to)) ||
    !$from.parent.type.allowsMarkType(markType)
  ) {
    return null
  }
  let crossesLine = false
  state.doc.nodesBetween(from, to, (node) => {
    if (node.type.name === "hardBreak") crossesLine = true
    return !crossesLine
  })
  if (crossesLine) return null
  const tr = state.tr.addMark(from, to, markType.create())
  const children: ProseMirrorNode[] = []
  tr.doc.resolve(from).parent.forEach((node) => {
    children.push(
      node.isAtom && !node.isText && node.type.name !== "hardBreak"
        ? state.schema.text("\uFFFC", node.marks)
        : node
    )
  })
  const paragraph = state.schema.nodes.paragraph!.create(null, children)
  const markdown = serializeEditorDoc(
    state.doc.type.create(null, paragraph)
  ).value
  const rebuilt = buildTiptapContent(markdown, {
    blocks: false,
    underscoreEmphasis: false,
  })
  const restored = state.schema.nodeFromJSON({ type: "doc", content: rebuilt })
  return paragraph.content.eq(restored.firstChild!.content) ? tr : null
}

/**
 * Only `*` triggers italic input rules so identifiers like `node_modules` or
 * `__init__` stay literal text.
 */
export const ComposerItalicExtension = Italic.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(starInputRegex, this.type)]
  },
})

export const ComposerBoldExtension = Bold.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(boldStarInputRegex, this.type)]
  },
})

export const ComposerStrikeExtension = Strike.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(strikeInputRegex, this.type)]
  },
})

function withoutBlockChords<Shortcuts extends Record<string, unknown>>(
  shortcuts: Shortcuts | undefined,
  drop: readonly string[]
): Shortcuts {
  return Object.fromEntries(
    Object.entries(shortcuts ?? {}).filter(([key]) => !drop.includes(key))
  ) as Shortcuts
}

const LIST_ITEM_CONTENT = "paragraph list*"
const LIST_NESTING_KEYS = ["Tab", "Shift-Tab"]

function listMarkerInputRule(
  find: RegExp,
  listType: "bulletList" | "orderedList"
): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match, chain }) => {
      const marker = match.groups?.marker ?? "-"
      const space = match.groups?.space ?? " "
      const carried = match.groups?.carried ?? ""
      const $from = state.doc.resolve(range.from)
      if ($from.parent.type.name !== "paragraph" || $from.depth !== 1)
        return null
      const command = chain()
        .deleteRange(range)
        .wrapInList(
          listType,
          listType === "orderedList"
            ? { start: Number.parseInt(marker, 10) || 1 }
            : {}
        )
        .updateAttributes("listItem", { marker, space })
      ;(carried ? command.insertContent(carried) : command).run()
      return undefined
    },
  })
}

const bulletToTaskInputRule = new InputRule({
  find: /^\[([ xX])\] $/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from)
    const item = $from.node(-1)
    if (
      $from.parent.type.name !== "paragraph" ||
      item?.type.name !== "listItem"
    )
      return null
    if (
      !["-", "*", "+"].includes(
        (item.attrs as { marker?: string }).marker ?? ""
      )
    )
      return null
    const checked = (match[1] ?? " ").toLowerCase() === "x"
    chain()
      .command(({ tr }) => {
        convertBulletItemToTask(tr, range.from, range.to, checked)
        return true
      })
      .run()
    return undefined
  },
})

function taskInputRule(type: NodeType): InputRule {
  const rule = wrappingInputRule({
    find: /^- \[([ xX])\] $/,
    type,
    getAttributes: (match) => ({ checked: match[1]?.toLowerCase() === "x" }),
  })
  return new InputRule({
    find: rule.find,
    handler: (props) =>
      props.state.doc.resolve(props.range.from).depth === 1
        ? rule.handler(props)
        : null,
  })
}

const blockquoteInputRule = new InputRule({
  find: /^>(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from)
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null
    chain()
      .deleteRange(range)
      .wrapIn("blockquote", { prefix: `>${match[1] ?? " "}` })
      .run()
    return undefined
  },
})

const horizontalRuleInputRule = new InputRule({
  find: /^(---|\*\*\*|___)\s?$/,
  handler: ({ state, range, match, chain }) => {
    const source = match[0] ?? "---"
    if (!source.startsWith("---") && !/\s$/.test(source)) return null
    const $from = state.doc.resolve(range.from)
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null
    chain()
      .deleteRange(range)
      .setHorizontalRule()
      .command(({ tr }) => {
        const $pos = tr.selection.$from
        const index = $pos.index(0) - 1
        if (index < 0) return true
        const rulePos = $pos.posAtIndex(index, 0)
        const rule = tr.doc.nodeAt(rulePos)
        if (rule?.type.name === "horizontalRule") {
          tr.setNodeMarkup(rulePos, undefined, { ...rule.attrs, source })
        }
        return true
      })
      .run()
    return undefined
  },
})

const headingInputRule = new InputRule({
  find: /^(#{1,6})(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from)
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null
    chain()
      .deleteRange(range)
      .setNode("heading", {
        level: match[1]?.length ?? 1,
        space: match[2] ?? " ",
      })
      .run()
    return undefined
  },
})

export const ComposerTaskListExtension = TaskList.extend({
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), ["Mod-Shift-9"])
  },
})

export const ComposerTaskItemExtension = TaskItem.extend({
  content: LIST_ITEM_CONTENT,
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: { default: "" },
      markerSpace: { default: " " },
      contentSpace: { default: null },
    }
  },
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), LIST_NESTING_KEYS)
  },
  addInputRules() {
    return [taskInputRule(this.type), bulletToTaskInputRule]
  },
}).configure({ nested: true })

export const ComposerCodeBlockExtension = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      language: { default: "" },
      fence: { default: "```" },
      close: { default: "\n```" },
    }
  },
  addInputRules() {
    return []
  },
  addKeyboardShortcuts() {
    return {
      ...withoutBlockChords(this.parent?.(), ["Mod-Alt-c"]),
      Backspace: () => unwrapCodeBlockAtStart(this.editor),
    }
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("div")
      dom.className = "composer-tiptap-codeblock"
      dom.setAttribute(
        "data-codeblock-language",
        String(node.attrs.language || "")
      )

      const header = document.createElement("div")
      header.className = "composer-tiptap-codeblock-header"
      header.contentEditable = "false"
      const badge = document.createElement("span")
      badge.className = "composer-tiptap-codeblock-lang"
      const lang = String(node.attrs.language || "").trim()
      badge.textContent = lang || "code"
      header.appendChild(badge)

      const pre = document.createElement("pre")
      const code = document.createElement("code")
      pre.appendChild(code)

      dom.appendChild(header)
      dom.appendChild(pre)

      return {
        dom,
        contentDOM: code,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false
          const nextLang = String(updatedNode.attrs.language || "").trim()
          dom.setAttribute("data-codeblock-language", nextLang)
          badge.textContent = nextLang || "code"
          return true
        },
        stopEvent(event) {
          return (
            event.target instanceof Element &&
            event.target.closest(".composer-tiptap-codeblock-header") !== null
          )
        },
      }
    }
  },
})

function unwrapCodeBlockAtStart(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection
  if (
    !empty ||
    $from.parent.type.name !== "codeBlock" ||
    $from.parentOffset !== 0
  )
    return false
  const { schema } = editor.state
  const paragraphs = $from.parent.textContent
    .split("\n")
    .map((line) =>
      schema.nodes.paragraph!.create(null, line ? schema.text(line) : null)
    )
  const start = $from.before()
  const tr = editor.state.tr.replaceWith(start, $from.after(), paragraphs)
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start + 1)))
  return true
}

function codeBlockSource(
  node: ProseMirrorNode,
  followed: boolean
): {
  open: string
  content: string
  close: string
} {
  const attrs = node.attrs as Record<string, unknown>
  let fence =
    typeof attrs.fence === "string" && attrs.fence ? attrs.fence : "```"
  const language = typeof attrs.language === "string" ? attrs.language : ""
  let close = typeof attrs.close === "string" ? attrs.close : ""
  const content = node.textContent
  const longest = Math.max(
    0,
    ...content
      .split("\n")
      .filter((line) => isClosingFence(line.replace(/^ {1,3}/, ""), fence))
      .map((line) => /^ {0,3}([`~]+)/.exec(line)![1]!.length)
  )
  if (longest > 0) {
    fence = fence[0]!.repeat(longest + 1)
    if (close) close = `\n${fence}`
  }
  if (!close && followed) close = `\n${fence}`
  return { open: `${fence}${language}${content ? "\n" : ""}`, content, close }
}

const ComposerListItemExtension = ListItem.extend({
  content: LIST_ITEM_CONTENT,
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: { default: "" },
      marker: { default: "-" },
      space: { default: " " },
    }
  },
  addCommands() {
    return {
      ...this.parent?.(),
      joinBackward:
        () =>
        ({ state, dispatch }) =>
          ((listItemTypeAt(state.selection.$from) !== null ||
            startsBelowList(state.selection.$from)) &&
            joinTextblockBackward(state, dispatch)) ||
          joinBackward(state, dispatch),
      joinForward:
        () =>
        ({ state, dispatch }) =>
          (listItemTypeAt(state.selection.$from) !== null &&
            deleteAcrossList(state, dispatch)) ||
          joinForward(state, dispatch),
    }
  },
  addKeyboardShortcuts() {
    return {
      ...withoutBlockChords(this.parent?.(), LIST_NESTING_KEYS),
      Backspace: () =>
        this.editor.commands.undoInputRule() ||
        backspaceAcrossList(this.editor),
      Delete: () =>
        deleteAcrossList(this.editor.state, this.editor.view.dispatch),
    }
  },
  renderHTML({ node, HTMLAttributes }) {
    const marker = String(node.attrs.marker)
    return [
      "li",
      mergeAttributes(HTMLAttributes, {
        "data-marker": marker,
        "data-marker-width": Math.min(marker.length, 10),
      }),
      0,
    ]
  },
})

export const ComposerListExtensions = [
  BulletList.extend({
    addProseMirrorPlugins() {
      return [
        ...(this.parent?.() ?? []),
        listNormalizationPlugin(() => this.editor.view.composing),
      ]
    },
    addInputRules() {
      return [
        listMarkerInputRule(/^(?<marker>[*+])(?<space>\s)$/, "bulletList"),
        listMarkerInputRule(
          /^(?<marker>-)(?<space>[ \t]+)(?<carried>[^\s[])$/,
          "bulletList"
        ),
      ]
    },
    addKeyboardShortcuts() {
      return withoutBlockChords(this.parent?.(), ["Mod-Shift-8"])
    },
  }),
  OrderedList.extend({
    addInputRules() {
      return [
        listMarkerInputRule(/^(?<marker>\d+[.)])(?<space>\s)$/, "orderedList"),
      ]
    },
    addKeyboardShortcuts() {
      return withoutBlockChords(this.parent?.(), ["Mod-Shift-7"])
    },
  }),
  ComposerListItemExtension,
]

const ComposerBlockquoteExtension = Blockquote.extend({
  content: "paragraph+",
  addAttributes() {
    return { ...this.parent?.(), prefix: { default: "> " } }
  },
  addInputRules() {
    return [blockquoteInputRule]
  },
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), ["Mod-Shift-b"])
  },
})

const ComposerHorizontalRuleExtension = HorizontalRule.extend({
  addAttributes() {
    return { ...this.parent?.(), source: { default: "---" } }
  },
  addInputRules() {
    return [horizontalRuleInputRule]
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        appendTransaction: (transactions, _, state) => {
          if (!transactions.some((tr) => tr.docChanged)) return null
          if (state.doc.lastChild?.type.name !== "horizontalRule") return null
          return state.tr.insert(
            state.doc.content.size,
            state.schema.nodes.paragraph!.create()
          )
        },
      }),
    ]
  },
})

function isTrailingLineAfterRule(doc: ProseMirrorNode, index: number): boolean {
  const block = doc.child(index)
  return (
    index === doc.childCount - 1 &&
    index > 0 &&
    block.type.name === "paragraph" &&
    block.content.size === 0 &&
    doc.child(index - 1).type.name === "horizontalRule"
  )
}

const ComposerHeadingExtension = Heading.extend({
  addAttributes() {
    return { ...this.parent?.(), space: { default: " " } }
  },
  addInputRules() {
    return [headingInputRule]
  },
  addKeyboardShortcuts() {
    return {}
  },
})

export const ComposerBlockExtensions = [
  ComposerBlockquoteExtension,
  ComposerHorizontalRuleExtension,
  ComposerHeadingExtension,
]

interface TaskLinePrefix {
  indent: string
  checked: boolean
  markerSpace: string
  contentSpace: string
}

function parseTaskPrefix(
  head: string
): { prefix: TaskLinePrefix; markerLength: number } | null {
  const match = head.match(/^([ \t]*)-([ \t]+)\[([ xX])\]([ \t]*)/)
  if (!match) return null
  const after = head.slice(match[0].length)
  if (after.length > 0 && !match[4]) return null
  return {
    prefix: {
      indent: match[1] ?? "",
      checked: (match[3] ?? " ").toLowerCase() === "x",
      markerSpace: match[2]!,
      contentSpace: match[4]!,
    },
    markerLength: match[0].length,
  }
}

export function parseOpeningFence(
  line: string
): { fence: string; language: string } | null {
  const match = /^(`{3,}|~{3,})([^\n]*)$/.exec(line)
  if (!match) return null
  const fence = match[1]!
  const language = match[2]!
  if (fence.startsWith("`") && language.includes("`")) return null
  return { fence, language }
}

export function isClosingFence(line: string, fence: string): boolean {
  const match = /^(`{3,}|~{3,})[ \t]*\r?$/.exec(line)
  if (!match) return false
  const run = match[1]!
  return run[0] === fence[0] && run.length >= fence.length
}

type ListLinePrefix =
  | ({ kind: "task" } & TaskLinePrefix)
  | {
      kind: "bullet" | "ordered"
      indent: string
      marker: string
      space: string
    }

function parseListPrefix(
  line: string
): { prefix: ListLinePrefix; markerLength: number } | null {
  const task = parseTaskPrefix(line)
  if (task)
    return {
      prefix: { kind: "task", ...task.prefix },
      markerLength: task.markerLength,
    }
  const ordered = /^([ \t]*)(\d+[.)])((?:[ \t]+)|$)/.exec(line)
  if (ordered) {
    return {
      prefix: {
        kind: "ordered",
        indent: ordered[1]!,
        marker: ordered[2]!,
        space: ordered[3]!,
      },
      markerLength: ordered[0].length,
    }
  }
  const bullet = /^([ \t]*)([-*+])((?:[ \t]+)|$)/.exec(line)
  if (bullet) {
    return {
      prefix: {
        kind: "bullet",
        indent: bullet[1]!,
        marker: bullet[2]!,
        space: bullet[3]!,
      },
      markerLength: bullet[0].length,
    }
  }
  return null
}

/** Fast check for whether markdown text contains block structures that benefit from an expanded composer card. */
export function hasBlockMarkdownSyntax(text: string): boolean {
  if (!text) return false
  return /(?:^|\n)[ \t]*(?:[-*+] |\d+[.)] |#{1,6} |> |```|~~~|---|___|\*\*\*)/.test(
    text
  )
}

function listNormalizationPlugin(isComposing: () => boolean) {
  let pending = new Set<number>()
  const key = new PluginKey("composerListNormalization")
  return new Plugin({
    key,
    props: {
      handleDOMEvents: {
        compositionend(view) {
          setTimeout(() => {
            if (!view.isDestroyed && !view.composing && pending.size > 0) {
              view.dispatch(view.state.tr)
            }
          })
          return false
        },
      },
    },
    appendTransaction(transactions, oldState, state) {
      const undoesInputRule = oldState.plugins.some(
        (plugin) => plugin.spec.isInputRules && plugin.getState(oldState)
      )
      if (undoesInputRule || transactions.some(isHistoryTransaction)) {
        pending.clear()
        return null
      }
      if (pending.size === 0 && !transactions.some((tr) => tr.docChanged))
        return null
      const changes = combineTransactionSteps(oldState.doc, [...transactions])
      pending = new Set(
        [...pending].flatMap((pos) => {
          const mapped = changes.mapping.mapResult(pos, 1)
          return mapped.deleted ? [] : [mapped.pos]
        })
      )
      for (const { newRange } of getChangedRanges(changes)) {
        state.doc.nodesBetween(newRange.from, newRange.to, (node, pos) => {
          if (node.type.name !== "paragraph") return false
          const parsed = parseListPrefix(paragraphText(node))
          if (parsed && newRange.from <= pos + 1 + parsed.markerLength)
            pending.add(pos)
          return false
        })
      }
      if (
        isComposing() ||
        transactions.some((tr) => tr.getMeta("composition") != null)
      )
        return null

      const tr = state.tr
      for (const pos of [...pending].sort((a, b) => b - a)) {
        pending.delete(pos)
        if (state.doc.resolve(pos).depth !== 0) continue
        const node = state.doc.nodeAt(pos)
        if (node?.type.name !== "paragraph") continue
        const text = paragraphText(node)
        const parsed = parseListPrefix(text)
        if (!parsed || parsed.prefix.indent) continue
        const { prefix, markerLength } = parsed
        if (
          Object.values(state.schema.marks).some((mark) =>
            node.rangeHasMark(0, markerLength, mark)
          )
        )
          continue
        const active =
          state.selection.$from.depth === 1 &&
          state.selection.$from.before(1) === pos
        const content = text.slice(markerLength)
        if (
          active &&
          (prefix.kind === "task"
            ? !prefix.contentSpace
            : prefix.kind === "bullet" &&
              prefix.marker === "-" &&
              (!content || /^\[(?:[ xX]\]?)?$/.test(content)))
        ) {
          pending.add(pos)
          continue
        }
        if (prefix.kind !== "task" && !prefix.space) continue
        const listType =
          state.schema.nodes[
            prefix.kind === "task"
              ? "taskList"
              : prefix.kind === "ordered"
                ? "orderedList"
                : "bulletList"
          ]
        if (!listType) continue
        const attrs =
          prefix.kind === "ordered"
            ? { start: Number.parseInt(prefix.marker, 10) || 1 }
            : {}
        const $from = tr.doc.resolve(pos + 1)
        const range = $from.blockRange()
        const wrapping = range && findWrapping(range, listType, attrs)
        if (!range || !wrapping) continue
        tr.wrap(range, wrapping)
        tr.setNodeMarkup(
          pos + 1,
          undefined,
          prefix.kind === "task"
            ? {
                checked: prefix.checked,
                indent: prefix.indent,
                markerSpace: prefix.markerSpace,
                contentSpace: prefix.contentSpace,
              }
            : {
                indent: prefix.indent,
                marker: prefix.marker,
                space: prefix.space,
              }
        )
        tr.delete(pos + 3, pos + 3 + markerLength)
        joinCompatibleLists(tr, pos + tr.doc.nodeAt(pos)!.nodeSize)
        joinCompatibleLists(tr, pos)
      }
      pending = new Set([...pending].map((pos) => tr.mapping.map(pos, 1)))
      return tr.docChanged ? tr : null
    },
  })
}

function paragraphText(node: ProseMirrorNode): string {
  return node.textBetween(0, node.content.size, undefined, "\ufffc")
}

function joinCompatibleLists(tr: Transaction, pos: number): void {
  const $pos = tr.doc.resolve(pos)
  const before = $pos.nodeBefore
  const after = $pos.nodeAfter
  const delimiter = (list: ProseMirrorNode) =>
    String(list.firstChild?.attrs.marker ?? "").slice(-1)
  if (
    before &&
    after &&
    before.type === after.type &&
    delimiter(before) === delimiter(after) &&
    canJoin(tr.doc, pos)
  ) {
    tr.join(pos)
  }
}

function listKey(prefix: ListLinePrefix): string {
  if (prefix.kind === "task") return "task"
  if (prefix.kind === "ordered") return `ordered:${prefix.marker.slice(-1)}`
  return `bullet:${prefix.marker}`
}

type InlineJson = Record<string, unknown>

interface DocLine {
  list: ListLinePrefix | null
  inline: InlineJson[]
}

interface PendingItem {
  prefix: ListLinePrefix
  content: InlineJson[]
  children: PendingList[]
}

interface PendingList {
  key: string
  items: PendingItem[]
}

function listJson(list: PendingList): InlineJson {
  const first = list.items[0]!.prefix
  const items = list.items.map((item) => {
    const content = [
      { type: "paragraph", content: item.content },
      ...item.children.map((child) => listJson(child)),
    ]
    if (item.prefix.kind === "task") {
      return {
        type: "taskItem",
        attrs: {
          checked: item.prefix.checked,
          indent: item.prefix.indent,
          markerSpace: item.prefix.markerSpace,
          contentSpace: item.prefix.contentSpace,
        },
        content,
      }
    }
    return {
      type: "listItem",
      attrs: {
        indent: item.prefix.indent,
        marker: item.prefix.marker,
        space: item.prefix.space,
      },
      content,
    }
  })
  if (first.kind === "task") return { type: "taskList", content: items }
  if (first.kind === "ordered") {
    return {
      type: "orderedList",
      attrs: { start: Number.parseInt(first.marker, 10) || 1 },
      content: items,
    }
  }
  return { type: "bulletList", content: items }
}

function textJsonForSpan(
  text: string,
  marks: RichTextMark[]
): Record<string, unknown> {
  const json: Record<string, unknown> = { type: "text", text }
  if (marks.length > 0) {
    json.marks = [...marks]
      .sort(
        (a, b) => MARK_NESTING_ORDER.indexOf(a) - MARK_NESTING_ORDER.indexOf(b)
      )
      .map((mark) => ({ type: MARK_TO_TIPTAP[mark] }))
  }
  return json
}

export function buildTiptapContent(
  value: string,
  options?: {
    styling?: boolean
    blocks?: boolean
    underscoreEmphasis?: boolean
  }
): Record<string, unknown>[] {
  const styling = options?.styling ?? true
  const blockSyntax = styling && (options?.blocks ?? true)

  const buildInline = (content: string): InlineJson[] => {
    if (!content) return []
    const spans = styling
      ? parseInlineMarkdown(content, options?.underscoreEmphasis ?? true)
      : [{ text: content, marks: [] }]
    const inline: InlineJson[] = []
    for (const span of spans) {
      if (span.text) inline.push(textJsonForSpan(span.text, span.marks))
    }
    return inline
  }

  const buildDocLine = (line: string): DocLine => {
    const parsed = blockSyntax ? parseListPrefix(line) : null
    const content = parsed ? line.slice(parsed.markerLength) : line
    return { list: parsed?.prefix ?? null, inline: buildInline(content) }
  }

  const sourceLines = value.split("\n")
  const entries: (
    | { code: Record<string, unknown> }
    | { rule: string }
    | { heading: { level: number; space: string; inline: InlineJson[] } }
    | { quote: { prefix: string; inline: InlineJson[] } }
    | { line: DocLine }
  )[] = []

  for (let index = 0; index < sourceLines.length; index += 1) {
    const line = sourceLines[index]!
    const opening = blockSyntax ? parseOpeningFence(line) : null
    if (!opening) {
      if (blockSyntax && /^([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$/.test(line)) {
        entries.push({ rule: line })
        continue
      }
      const heading = blockSyntax
        ? /^(#{1,6})([ \t]+)([^\n]*)$/.exec(line)
        : null
      if (heading) {
        entries.push({
          heading: {
            level: heading[1]!.length,
            space: heading[2]!,
            inline: buildInline(heading[3]!),
          },
        })
        continue
      }
      const quote = blockSyntax ? /^(>[ \t]*)([^\n]*)$/.exec(line) : null
      if (quote) {
        entries.push({
          quote: { prefix: quote[1]!, inline: buildInline(quote[2]!) },
        })
      } else {
        entries.push({ line: buildDocLine(line) })
      }
      continue
    }
    const language = opening.language
    const body: string[] = []
    let cursor = index + 1
    let close = ""
    while (cursor < sourceLines.length) {
      const candidate = sourceLines[cursor]!
      if (isClosingFence(candidate, opening.fence)) {
        close = `\n${candidate}`
        break
      }
      body.push(candidate)
      cursor += 1
    }
    const closed = cursor < sourceLines.length
    const content = body.join("\n")
    entries.push({
      code: {
        type: "codeBlock",
        attrs: { language, fence: opening.fence, close },
        ...(content ? { content: [{ type: "text", text: content }] } : {}),
      },
    })
    index = closed ? cursor : sourceLines.length
  }

  const blocks: Record<string, unknown>[] = []
  let rootLists: PendingList[] = []
  let stack: { indent: string; list: PendingList; container: PendingList[] }[] =
    []
  const flushLists = () => {
    for (const list of rootLists) blocks.push(listJson(list))
    rootLists = []
    stack = []
  }
  const openList = (container: PendingList[], key: string): PendingList => {
    const list = { key, items: [] }
    container.push(list)
    return list
  }
  let openQuote: { prefix: string; content: InlineJson[][] } | null = null
  const flushQuote = () => {
    if (!openQuote) return
    blocks.push({
      type: "blockquote",
      attrs: { prefix: openQuote.prefix },
      content: openQuote.content.map((inline) => ({
        type: "paragraph",
        content: inline,
      })),
    })
    openQuote = null
  }
  const isProseLine = (
    entry: (typeof entries)[number] | undefined,
    empty: boolean
  ) =>
    entry !== undefined &&
    "line" in entry &&
    !entry.line.list &&
    (entry.line.inline.length === 0) === empty

  for (const [entryIndex, entry] of entries.entries()) {
    if ("quote" in entry) {
      flushLists()
      if (openQuote && openQuote.prefix !== entry.quote.prefix) flushQuote()
      openQuote ??= { prefix: entry.quote.prefix, content: [] }
      openQuote.content.push(entry.quote.inline)
      continue
    }
    let proseIndex = entryIndex + 1
    if (
      openQuote === null &&
      rootLists.length > 0 &&
      isProseLine(entry, true)
    ) {
      while (isProseLine(entries[proseIndex], true)) proseIndex += 1
    }
    const blockSeparator =
      (openQuote !== null || rootLists.length > 0) &&
      isProseLine(entry, true) &&
      isProseLine(entries[proseIndex], false)
    flushQuote()
    if (blockSeparator) {
      flushLists()
      continue
    }
    if ("code" in entry) {
      flushLists()
      blocks.push(entry.code)
      continue
    }
    if ("rule" in entry) {
      flushLists()
      blocks.push({ type: "horizontalRule", attrs: { source: entry.rule } })
      continue
    }
    if ("heading" in entry) {
      flushLists()
      blocks.push({
        type: "heading",
        attrs: { level: entry.heading.level, space: entry.heading.space },
        content: entry.heading.inline,
      })
      continue
    }
    const line = entry.line
    if (!line.list) {
      flushLists()
      blocks.push({ type: "paragraph", content: line.inline })
      continue
    }
    const item: PendingItem = {
      prefix: line.list,
      content: line.inline,
      children: [],
    }
    const key = listKey(line.list)
    const indent = line.list.indent
    for (;;) {
      const top = stack[stack.length - 1]
      if (!top) {
        stack.push({
          indent,
          list: openList(rootLists, key),
          container: rootLists,
        })
        continue
      }
      if (top.indent === indent) {
        if (top.list.key !== key) top.list = openList(top.container, key)
        top.list.items.push(item)
        break
      }
      if (top.indent !== "" && !indent.startsWith(top.indent)) {
        if (stack.length > 1) {
          stack.pop()
          continue
        }
        top.indent = indent
        if (top.list.key !== key) top.list = openList(top.container, key)
        top.list.items.push(item)
        break
      }
      const parent = top.list.items[top.list.items.length - 1]
      if (!parent) {
        top.list.items.push(item)
        break
      }
      const list = openList(parent.children, key)
      stack.push({ indent, list, container: parent.children })
      list.items.push(item)
      break
    }
  }
  flushQuote()
  flushLists()
  return blocks
}

export function buildDocJson(
  value: string,
  options?: { styling?: boolean; underscoreEmphasis?: boolean }
) {
  const content = buildTiptapContent(value, {
    ...options,
    underscoreEmphasis: options?.underscoreEmphasis ?? false,
  })
  if (content.at(-1)?.type === "horizontalRule") {
    content.push({ type: "paragraph" })
  }
  return { type: "doc", content }
}

export interface RichRun {
  kind: "text" | "token" | "break" | "prefix"
  flatStart: number
  docLen: number
  mdLen: number
  openLen: number
  closeLen: number
  pmPos: number
  mdStart: number
  nodeName?: string
}

export interface RichDocMap {
  readonly value: string
  readonly runs: ReadonlyArray<Readonly<RichRun>>
  readonly docLength: number
}

interface RichAccumulator {
  runs: RichRun[]
  value: string
  flat: number
  md: number
}

function pushBreakRun(acc: RichAccumulator, position?: number): void {
  const previous = acc.runs[acc.runs.length - 1]
  const pmPos = position ?? (previous ? previous.pmPos + previous.docLen : 1)
  acc.runs.push({
    kind: "break",
    flatStart: acc.flat,
    docLen: 1,
    mdLen: 1,
    openLen: 0,
    closeLen: 0,
    pmPos,
    mdStart: acc.md,
  })
  acc.value += "\n"
  acc.flat += 1
  acc.md += 1
}

function horizontalRuleSource(block: ProseMirrorNode): string {
  const source = (block.attrs as Record<string, unknown>).source
  return typeof source === "string" && source ? source : "---"
}

function needsBlankLineBetween(
  blocks: readonly ProseMirrorNode[],
  index: number
): boolean {
  const previous = blocks[index - 1]!
  const block = blocks[index]!
  const isEmptyParagraph = (node: ProseMirrorNode | undefined) =>
    node?.type.name === "paragraph" && node.content.size === 0
  if (LIST_NODE_NAMES.has(previous.type.name)) {
    let next = index
    while (isEmptyParagraph(blocks[next])) next += 1
    return blocks[next]?.type.name === "paragraph"
  }
  if (previous.type.name === "blockquote") {
    return block.type.name === "paragraph" && block.content.size > 0
  }
  return (
    block.type.name === "horizontalRule" &&
    previous.type.name === "paragraph" &&
    previous.content.size > 0 &&
    /^-+[ \t]*\r?$/.test(horizontalRuleSource(block))
  )
}

function pushBlankLineRun(acc: RichAccumulator, pmPos: number): void {
  acc.runs.push({
    kind: "prefix",
    flatStart: acc.flat,
    docLen: 0,
    mdLen: 1,
    openLen: 0,
    closeLen: 0,
    pmPos,
    mdStart: acc.md,
  })
  acc.value += "\n"
  acc.md += 1
}

function appendInlineRuns(
  container: ProseMirrorNode,
  contentStart: number,
  acc: RichAccumulator
): void {
  const children: ProseMirrorNode[] = []
  container.forEach((child) => {
    if (
      !child.isText ||
      child.marks.some((mark) => mark.type.name === "code")
    ) {
      children.push(child)
      return
    }
    const text = child.text!
    const start = text.length - text.trimStart().length
    const end = Math.max(start, text.trimEnd().length)
    let offset = 0
    for (const boundary of [start, end, text.length]) {
      if (boundary > offset) children.push(child.cut(offset, boundary))
      offset = boundary
    }
  })
  for (const mark of MARK_NESTING_ORDER) {
    if (mark === "code") continue
    for (const direction of [1, -1]) {
      let hasContent = false
      for (
        let index = direction === 1 ? 0 : children.length - 1;
        index >= 0 && index < children.length;
        index += direction
      ) {
        const child = children[index]!
        if (
          child.type.name === "hardBreak" ||
          !child.marks.some((item) => item.type.name === mark)
        ) {
          hasContent = false
        } else if (
          child.isText &&
          !child.marks.some((item) => item.type.name === "code") &&
          /^\s+$/.test(child.text!)
        ) {
          if (!hasContent) {
            children[index] = child.mark(
              child.marks.filter((item) => item.type.name !== mark)
            )
          }
        } else {
          hasContent = true
        }
      }
    }
  }
  const markEnds = new Map<RichTextMark, number>()
  const orderedMarks: RichTextMark[][] = []
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index]!
    const marks =
      child.type.name === "hardBreak"
        ? []
        : child.marks
            .map((mark) => TIPTAP_TO_MARK[mark.type.name])
            .filter((mark): mark is RichTextMark => Boolean(mark))
    for (const mark of MARK_NESTING_ORDER) {
      if (!marks.includes(mark)) markEnds.delete(mark)
      else if (!markEnds.has(mark)) markEnds.set(mark, index)
    }
    orderedMarks[index] = marks.sort(
      (a, b) =>
        markEnds.get(b)! - markEnds.get(a)! ||
        MARK_NESTING_ORDER.indexOf(a) - MARK_NESTING_ORDER.indexOf(b)
    )
  }
  for (let index = 1; index < orderedMarks.length; index += 1) {
    const marks = orderedMarks[index]!
    const retained: RichTextMark[] = []
    for (const mark of orderedMarks[index - 1]!) {
      if (!marks.includes(mark)) break
      retained.push(mark)
    }
    orderedMarks[index] = [
      ...retained,
      ...marks.filter((mark) => !retained.includes(mark)),
    ]
  }
  const commonLength = (left: RichTextMark[], right: RichTextMark[]) => {
    let index = 0
    while (index < left.length && left[index] === right[index]) index += 1
    return index
  }
  const codeDelimiters: (string | undefined)[] = new Array(children.length)
  for (let index = 0; index < children.length; index += 1) {
    const marks = orderedMarks[index]!
    const prevCommon = commonLength(marks, orderedMarks[index - 1] ?? [])
    const opensCode = marks.slice(prevCommon).includes("code")
    if (!opensCode) continue
    let endIndex = index
    let maxBacktickRun = 0
    while (endIndex < children.length) {
      const text = children[endIndex]!.isText ? children[endIndex]!.text! : ""
      for (const match of text.matchAll(/`+/g)) {
        if (match[0].length > maxBacktickRun) maxBacktickRun = match[0].length
      }
      const nextCommon = commonLength(
        orderedMarks[endIndex]!,
        orderedMarks[endIndex + 1] ?? []
      )
      if (!orderedMarks[endIndex]!.slice(0, nextCommon).includes("code")) break
      endIndex += 1
    }
    const delimiter = "`".repeat(maxBacktickRun + 1)
    for (let j = index; j <= endIndex; j += 1) {
      codeDelimiters[j] = delimiter
    }
  }
  const delimiterFor = (mark: RichTextMark, index: number) =>
    mark === "code"
      ? (codeDelimiters[index] ?? RICH_TEXT_DELIMITERS.code)
      : RICH_TEXT_DELIMITERS[mark]
  let inlineOffset = 0
  children.forEach((child, index) => {
    const pmPos = contentStart + inlineOffset
    inlineOffset += child.nodeSize
    if (child.type.name === "hardBreak") {
      pushBreakRun(acc, pmPos)
      return
    }
    const marks = orderedMarks[index]!
    const open = marks
      .slice(commonLength(marks, orderedMarks[index - 1] ?? []))
      .map((mark) => delimiterFor(mark, index))
      .join("")
    const close = marks
      .slice(commonLength(marks, orderedMarks[index + 1] ?? []))
      .toReversed()
      .map((mark) => delimiterFor(mark, index))
      .join("")
    const source = child.isText ? child.text! : ""
    const docLen = child.isText ? source.length : 1
    const mdText = open + source + close
    acc.runs.push({
      kind: child.isText ? "text" : "token",
      flatStart: acc.flat,
      docLen,
      mdLen: mdText.length,
      openLen: open.length,
      closeLen: close.length,
      pmPos,
      mdStart: acc.md,
      ...(child.isText ? {} : { nodeName: child.type.name }),
    })
    acc.value += mdText
    acc.flat += docLen
    acc.md += mdText.length
  })
  if (children.length === 0) {
    acc.runs.push({
      kind: "text",
      flatStart: acc.flat,
      docLen: 0,
      mdLen: 0,
      openLen: 0,
      closeLen: 0,
      pmPos: contentStart,
      mdStart: acc.md,
    })
  }
}

const LIST_NODE_NAMES = new Set(["taskList", "bulletList", "orderedList"])
const LIST_ITEM_NODE_NAMES = new Set(["taskItem", "listItem"])

function computeListDepth($pos: ResolvedPos): number {
  let depth = 0
  for (let d = $pos.depth; d > 0; d -= 1) {
    if (LIST_NODE_NAMES.has($pos.node(d).type.name)) depth += 1
  }
  return Math.max(0, depth - 1)
}

function alignListItemWithSiblings(tr: Transaction, itemType: string): void {
  const $pos = tr.selection.$from
  if ($pos.depth < 3 || $pos.node(-1).type.name !== itemType) return
  const item = $pos.node(-1)
  const list = $pos.node(-2)
  const index = $pos.index(-2)
  const sibling =
    index > 0
      ? list.child(index - 1)
      : index + 1 < list.childCount
        ? list.child(index + 1)
        : null
  const expectedIndent = sibling
    ? String(sibling.attrs.indent ?? "")
    : "  ".repeat(computeListDepth($pos))
  const attrs: Record<string, unknown> = {
    ...item.attrs,
    indent: expectedIndent,
  }
  if (item.type.name === "taskItem") {
    attrs.markerSpace = sibling ? sibling.attrs.markerSpace : " "
  } else if (list.type.name === "orderedList") {
    const siblingMarker =
      sibling && typeof sibling.attrs.marker === "string"
        ? sibling.attrs.marker
        : null
    if (index > 0 && siblingMarker && /^\d+[.)]$/.test(siblingMarker)) {
      attrs.marker = nextOrderedMarkerText(siblingMarker)
    } else if (index === 0) {
      const currentMarker =
        typeof item.attrs.marker === "string" ? item.attrs.marker : "1."
      const delim = currentMarker.endsWith(")") ? ")" : "."
      attrs.marker = `1${delim}`
    }
  } else {
    attrs.marker =
      sibling && typeof sibling.attrs.marker === "string"
        ? sibling.attrs.marker
        : "-"
  }
  tr.setNodeMarkup($pos.before(-1), undefined, attrs)
  if (typeof attrs.marker === "string" && /^\d+[.)]$/.test(attrs.marker)) {
    renumberFollowingItems(tr, $pos.before(-2), index, attrs.marker)
  }
}

function renumberFollowingItems(
  tr: Transaction,
  listPos: number,
  index: number,
  marker: string
): void {
  const list = tr.doc.nodeAt(listPos)
  if (!list) return
  let pos = listPos + 1
  let previous = marker
  list.forEach((child, _, childIndex) => {
    if (childIndex > index) {
      previous = nextOrderedMarkerText(previous)
      if (child.attrs.marker !== previous) {
        tr.setNodeMarkup(pos, undefined, { ...child.attrs, marker: previous })
      }
    }
    pos += child.nodeSize
  })
}

function leadingCheckboxLength(paragraph: ProseMirrorNode): number {
  const first = paragraph.firstChild
  if (!first?.isText) return 0
  return /^\[[ xX]\](?:[ \t]+|$)/.exec(first.text ?? "")?.[0].length ?? 0
}

export function splitOrLiftListItem(editor: Editor, prepare: Command): boolean {
  const $from = editor.state.selection.$from
  const itemType = listItemTypeAt($from)
  if (!itemType) return false
  const emptyItem = $from.parent.content.size === 0
  const move: Command = ({ commands, tr }) => {
    const $pos = tr.selection.$from
    const checkbox =
      itemType === "listItem" ? leadingCheckboxLength($pos.parent) : 0
    const task = checkbox > 0 && $pos.parentOffset >= checkbox
    const emptyTask = task && checkbox === $pos.parent.content.size
    const empty = emptyItem || emptyTask
    const moved =
      (!emptyTask &&
        commands.splitListItem(
          itemType,
          itemType === "taskItem" ? { checked: false } : { space: " " }
        )) ||
      (empty && commands.liftListItem(itemType))
    if (!moved) return false
    if (emptyTask)
      tr.delete(tr.selection.$from.start(), tr.selection.$from.end())
    alignListItemWithSiblings(tr, itemType)
    if (task && !empty) tr.insertText("[ ] ", tr.selection.from)
    return true
  }
  return (
    editor.can().command(move) &&
    editor.chain().command(prepare).command(move).run()
  )
}

/** Tab / Shift+Tab nesting for bullet, ordered, and task lists while keeping serialized indents & numbering accurate. */
export function indentListItem(
  editor: Editor,
  direction: "in" | "out"
): boolean {
  const $from = editor.state.selection.$from
  const itemType = listItemTypeAt($from)
  if (!itemType) return false
  const cmd: Command = ({ commands, tr }) => {
    const moved =
      direction === "in"
        ? commands.sinkListItem(itemType)
        : commands.liftListItem(itemType)
    if (!moved) return false
    alignListItemWithSiblings(tr, itemType)
    return true
  }
  return editor.chain().command(cmd).run()
}

export function convertBulletItemToTask(
  tr: Transaction,
  from: number,
  to: number,
  checked: boolean
): void {
  tr.delete(from, to)
  const $pos = tr.doc.resolve(from)
  const item = $pos.node(-1)
  const list = $pos.node(-2)
  const index = $pos.index(-2)
  const { schema } = tr.doc.type
  const before: ProseMirrorNode[] = []
  const after: ProseMirrorNode[] = []
  list.forEach((child, _, childIndex) => {
    if (childIndex < index) before.push(child)
    else if (childIndex > index) after.push(child)
  })
  const markerSpace =
    typeof item.attrs.space === "string" && item.attrs.space
      ? item.attrs.space
      : " "
  const task = schema.nodes.taskItem!.create(
    { checked, indent: item.attrs.indent, markerSpace },
    item.content
  )
  const lists = [
    ...(before.length > 0 ? [list.copy(Fragment.from(before))] : []),
    schema.nodes.taskList!.create(null, task),
    ...(after.length > 0 ? [list.copy(Fragment.from(after))] : []),
  ]
  const listStart = $pos.before(-2)
  tr.replaceWith(listStart, listStart + list.nodeSize, lists)
  const caret = listStart + (before.length > 0 ? lists[0]!.nodeSize : 0) + 3
  tr.setSelection(TextSelection.create(tr.doc, caret))
}

export function listItemTypeAt(
  $pos: ResolvedPos
): "listItem" | "taskItem" | null {
  const name = $pos.depth > 1 ? $pos.node(-1).type.name : null
  return name === "listItem" || name === "taskItem" ? name : null
}

function backspaceAcrossList(editor: Editor): boolean {
  const { state } = editor
  const { $from, empty } = state.selection
  if (!empty || $from.parentOffset !== 0) return false
  const itemType = listItemTypeAt($from)
  if (itemType && $from.index(-1) === 0) {
    const lift: Command = ({ commands, tr }) => {
      const moved = commands.liftListItem(itemType)
      if (moved) alignListItemWithSiblings(tr, itemType)
      return moved
    }
    return (
      editor.chain().command(lift).run() ||
      joinTextblockBackward(state, editor.view.dispatch)
    )
  }
  return (
    startsBelowList($from) && joinTextblockBackward(state, editor.view.dispatch)
  )
}

function startsBelowList($from: ResolvedPos): boolean {
  const before =
    $from.depth === 1 ? $from.node(0).maybeChild($from.index(0) - 1) : null
  return (
    before !== null &&
    LIST_NODE_NAMES.has(before.type.name) &&
    $from.parent.type.name !== "codeBlock"
  )
}

function deleteAcrossList(
  state: EditorState,
  dispatch?: (tr: Transaction) => void
): boolean {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.isTextblock || $from.depth === 0) return false
  if ($from.parentOffset !== $from.parent.content.size) return false
  const next = Selection.findFrom(state.doc.resolve($from.after()), 1, true)
  if (!next) return false
  if (next.$from.parent.type.name === "codeBlock")
    return $from.parent.type.name !== "codeBlock"
  if (!listItemTypeAt($from) && !listItemTypeAt(next.$from)) return false
  return joinTextblockForward(state, dispatch)
}

function listItemPrefix(item: ProseMirrorNode, empty: boolean): string {
  const attrs = item.attrs as Record<string, unknown>
  const indent = typeof attrs.indent === "string" ? attrs.indent : ""
  if (item.type.name === "taskItem") {
    const markerSpace =
      typeof attrs.markerSpace === "string" ? attrs.markerSpace : " "
    const contentSpace =
      typeof attrs.contentSpace === "string"
        ? attrs.contentSpace || (empty ? "" : " ")
        : empty
          ? ""
          : " "
    return `${indent}-${markerSpace}[${attrs.checked === true ? "x" : " "}]${contentSpace}`
  }
  const marker =
    typeof attrs.marker === "string" && attrs.marker ? attrs.marker : "-"
  const space =
    typeof attrs.space === "string"
      ? attrs.space || (empty ? "" : " ")
      : empty
        ? ""
        : " "
  return `${indent}${marker}${space}`
}

function walkList(
  list: ProseMirrorNode,
  listStart: number,
  acc: RichAccumulator
): void {
  let itemPos = listStart + 1
  let firstItem = true
  list.content.forEach((item) => {
    if (!firstItem) pushBreakRun(acc)
    firstItem = false
    const itemContentStart = itemPos + 1
    const first = item.firstChild
    const empty =
      first?.type.name === "paragraph" && first.content.childCount === 0
    const prefix = listItemPrefix(item, empty)
    acc.runs.push({
      kind: "prefix",
      flatStart: acc.flat,
      docLen: 0,
      mdLen: prefix.length,
      openLen: 0,
      closeLen: 0,
      pmPos: itemContentStart + 1,
      mdStart: acc.md,
    })
    acc.value += prefix
    acc.md += prefix.length
    let childPos = itemContentStart
    let firstBlock = true
    item.content.forEach((child) => {
      if (!firstBlock) pushBreakRun(acc)
      firstBlock = false
      if (LIST_NODE_NAMES.has(child.type.name)) {
        walkList(child, childPos, acc)
      } else if (child.type.name === "paragraph") {
        appendInlineRuns(child, childPos + 1, acc)
      }
      childPos += child.nodeSize
    })
    itemPos += item.nodeSize
  })
}

function appendCodeBlockRun(
  block: ProseMirrorNode,
  pmPos: number,
  followed: boolean,
  acc: RichAccumulator
): void {
  const { open, content, close } = codeBlockSource(block, followed)
  const mdLen = open.length + content.length + close.length
  acc.runs.push({
    kind: "text",
    flatStart: acc.flat,
    docLen: content.length,
    mdLen,
    openLen: open.length,
    closeLen: close.length,
    pmPos,
    mdStart: acc.md,
    nodeName: "codeBlock",
  })
  acc.flat += content.length
  acc.md += mdLen
  acc.value += open + content + close
}

function walkBlockquote(
  quote: ProseMirrorNode,
  quoteStart: number,
  acc: RichAccumulator
): void {
  const attrs = quote.attrs as Record<string, unknown>
  const prefix = typeof attrs.prefix === "string" ? attrs.prefix : "> "
  let childPos = quoteStart + 1
  let firstLine = true
  quote.content.forEach((child) => {
    if (!firstLine) pushBreakRun(acc)
    firstLine = false
    acc.runs.push({
      kind: "prefix",
      flatStart: acc.flat,
      docLen: 0,
      mdLen: prefix.length,
      openLen: 0,
      closeLen: 0,
      pmPos: childPos + 1,
      mdStart: acc.md,
    })
    acc.value += prefix
    acc.md += prefix.length
    if (child.type.name === "paragraph")
      appendInlineRuns(child, childPos + 1, acc)
    childPos += child.nodeSize
  })
}

export function serializeSelection(
  doc: ProseMirrorNode,
  from: number,
  to: number
): string {
  const slice = doc.slice(from, to)
  const $from = doc.resolve(from)
  let depth = $from.sharedDepth(to)
  let content: Fragment | ProseMirrorNode = slice.content
  if (slice.content.firstChild?.isInline) {
    content = doc.type.schema.nodes.paragraph!.create(null, slice.content)
  } else {
    while (depth > 0) {
      const shared = $from.node(depth)
      content = shared.copy(Fragment.from(content))
      if (!LIST_ITEM_NODE_NAMES.has(shared.type.name)) break
      depth -= 1
    }
  }
  return serializeEditorDoc(doc.type.create(null, content)).value
}

const serializedDocs = new WeakMap<ProseMirrorNode, RichDocMap>()

export function serializeEditorDoc(doc: ProseMirrorNode): RichDocMap {
  let map = serializedDocs.get(doc)
  if (!map) {
    map = serializeDoc(doc)
    serializedDocs.set(doc, map)
  }
  return map
}

function serializeDoc(doc: ProseMirrorNode): RichDocMap {
  const acc: RichAccumulator = { runs: [], value: "", flat: 0, md: 0 }
  const blocks: ProseMirrorNode[] = []
  doc.content.forEach((node) => {
    blocks.push(node)
  })

  let pmBlockStart = 0
  blocks.forEach((block, blockIndex) => {
    if (blockIndex > 0 && !isTrailingLineAfterRule(doc, blockIndex))
      pushBreakRun(acc)
    if (blockIndex > 0 && needsBlankLineBetween(blocks, blockIndex)) {
      pushBlankLineRun(acc, pmBlockStart + 1)
    }
    if (LIST_NODE_NAMES.has(block.type.name)) {
      walkList(block, pmBlockStart, acc)
    } else if (block.type.name === "codeBlock") {
      appendCodeBlockRun(
        block,
        pmBlockStart + 1,
        blockIndex < blocks.length - 1,
        acc
      )
    } else if (block.type.name === "blockquote") {
      walkBlockquote(block, pmBlockStart, acc)
    } else if (block.type.name === "heading") {
      const attrs = block.attrs as Record<string, unknown>
      const level = typeof attrs.level === "number" ? attrs.level : 1
      const space = typeof attrs.space === "string" ? attrs.space : " "
      const prefix = `${"#".repeat(level)}${space}`
      acc.runs.push({
        kind: "prefix",
        flatStart: acc.flat,
        docLen: 0,
        mdLen: prefix.length,
        openLen: 0,
        closeLen: 0,
        pmPos: pmBlockStart + 1,
        mdStart: acc.md,
      })
      acc.value += prefix
      acc.md += prefix.length
      appendInlineRuns(block, pmBlockStart + 1, acc)
    } else if (block.type.name === "horizontalRule") {
      const source = horizontalRuleSource(block)
      acc.runs.push({
        kind: "prefix",
        flatStart: acc.flat,
        docLen: 0,
        mdLen: source.length,
        openLen: 0,
        closeLen: 0,
        pmPos: pmBlockStart + block.nodeSize,
        mdStart: acc.md,
      })
      acc.value += source
      acc.md += source.length
    } else if (block.type.name === "paragraph") {
      appendInlineRuns(block, pmBlockStart + 1, acc)
    }
    pmBlockStart += block.nodeSize
  })

  return {
    value: acc.value,
    runs: acc.runs,
    docLength: acc.flat,
  }
}

function runOwnsOffset(run: RichRun, flatOffset: number): boolean {
  const end = run.flatStart + run.docLen
  return (
    flatOffset < end || (flatOffset === end && run.nodeName === "codeBlock")
  )
}

export function flatToMarkdown(map: RichDocMap, flatOffset: number): number {
  const bounded = Math.max(0, Math.min(flatOffset, map.docLength))
  for (const run of map.runs) {
    if (runOwnsOffset(run, bounded)) {
      if (run.kind === "text" || run.kind === "token") {
        return run.mdStart + run.openLen + (bounded - run.flatStart)
      }
      return run.mdStart + (bounded - run.flatStart)
    }
  }
  const last = map.runs[map.runs.length - 1]
  return last ? last.mdStart + last.mdLen : 0
}

export function markdownToFlat(
  map: RichDocMap,
  markdownOffset: number
): number {
  for (const run of map.runs) {
    if (markdownOffset < run.mdStart + run.mdLen) {
      if (run.kind === "prefix") return run.flatStart
      if (run.kind === "text" || run.kind === "token") {
        const within = markdownOffset - run.mdStart
        if (within <= run.openLen) return run.flatStart
        if (run.kind === "token" || within >= run.openLen + run.docLen) {
          return run.flatStart + run.docLen
        }
        return run.flatStart + (within - run.openLen)
      }
      return run.flatStart + (markdownOffset - run.mdStart)
    }
  }
  return map.docLength
}

export function flatToPm(map: RichDocMap, flatOffset: number): number {
  const bounded = Math.max(0, Math.min(flatOffset, map.docLength))
  for (const run of map.runs) {
    if (bounded < run.flatStart + run.docLen) {
      return run.pmPos + (bounded - run.flatStart)
    }
  }
  const last = map.runs[map.runs.length - 1]
  if (!last) return 1
  return last.pmPos + last.docLen
}

export function pmToFlat(map: RichDocMap, pmPos: number): number {
  for (const run of map.runs) {
    if (pmPos >= run.pmPos && pmPos <= run.pmPos + run.docLen) {
      if (run.kind === "token" && pmPos === run.pmPos + run.docLen) {
        return run.flatStart + run.docLen
      }
      return run.flatStart + Math.min(pmPos - run.pmPos, run.docLen)
    }
  }
  let best = 0
  for (const run of map.runs) {
    if (run.pmPos <= pmPos) best = run.flatStart + run.docLen
  }
  return Math.max(0, Math.min(best, map.docLength))
}

export function hasAncestor($pos: ResolvedPos, name: string): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === name) return true
  }
  return false
}

export function isInCodeBlock(view: EditorView): boolean {
  return view.state.selection.$from.parent.type.spec.code === true
}

export function isInCode(view: EditorView): boolean {
  if (isInCodeBlock(view)) return true
  const {
    selection: { $from },
    schema,
  } = view.state
  if (schema.marks.code?.isInSet($from.marks())) return true
  const sourceType = schema.marks[MARKDOWN_SOURCE_MARK]
  if (!sourceType) return false
  const regions: { from: number; to: number }[] = []
  $from.parent.forEach((child, offset) => {
    if (!sourceType.isInSet(child.marks)) return
    const last = regions.at(-1)
    if (last?.to === offset) last.to += child.nodeSize
    else regions.push({ from: offset, to: offset + child.nodeSize })
  })
  const caret = $from.parentOffset
  const region = regions.find(({ from, to }) => from <= caret && caret <= to)
  if (!region) return false
  const units = inlineMarkdownUnitMarks(
    $from.parent.textBetween(region.from, region.to, undefined, "\uFFFC")
  )
  const at = caret - region.from
  return Boolean(units[at - 1]?.includes("code") || units[at]?.includes("code"))
}

function styleMarks(marks: readonly Mark[]): readonly Mark[] {
  return marks.filter((mark) => mark.type.name !== MARKDOWN_SOURCE_MARK)
}

function styledEdge(state: EditorState) {
  const { selection } = state
  if (!selection.empty) return null
  const { $from } = selection
  if (!$from.parent.inlineContent) return null
  const before = styleMarks($from.nodeBefore?.marks ?? Mark.none)
  const after = styleMarks($from.nodeAfter?.marks ?? Mark.none)
  if (Mark.sameSet(before, after)) return null
  return {
    before,
    after,
    current: styleMarks(state.storedMarks ?? $from.marks()),
  }
}

export function caretTakesMarksBefore(state: EditorState): boolean {
  const edge = styledEdge(state)
  return edge !== null && Mark.sameSet(edge.current, edge.before)
}

export function stepCaretAcrossStyledEdge(
  state: EditorState,
  direction: -1 | 1
): Transaction | null {
  const edge = styledEdge(state)
  if (!edge) return null
  if (
    !Mark.sameSet(edge.current, edge.before) &&
    !Mark.sameSet(edge.current, edge.after)
  ) {
    return null
  }
  const target = direction === -1 ? edge.before : edge.after
  if (Mark.sameSet(edge.current, target)) return null
  return state.tr.setStoredMarks(target)
}
