import type { Editor, JSONContent } from "@tiptap/core"
import { closeHistory, undo, undoDepth } from "@tiptap/pm/history"
import {
  DOMSerializer,
  Fragment,
  Mark,
  type Node as ProseMirrorNode,
} from "@tiptap/pm/model"
import { Transform } from "@tiptap/pm/transform"
import {
  documentEditorMarkdown,
  parseDocumentEditorContent,
  serializeDocumentEditorNode,
} from "./documentEditorEngine"

export interface DocumentAssistantBlock {
  id: string
  from: number
  to: number
  type: string
  text: string
  html: string
  json: JSONContent
}

export interface DocumentAssistantSnapshot {
  serializedMarkdown: string
  documentJSON: JSONContent
  fingerprint: string
  blocks: DocumentAssistantBlock[]
  selection: { from: number; to: number; text: string; blockIds: string[] }
}

export type DocumentAssistantOperation =
  | { type: "replace_text"; blockId: string; before: string; after: string }
  | {
      type: "replace_block" | "insert_before" | "insert_after"
      blockId: string
      content: string
    }
  | { type: "delete_block"; blockId: string }
  | { type: "append"; content: string }

export interface PreparedDocumentAssistantProposal {
  id: string
  beforeHTML: string
  afterHTML: string
  beforeMarkdown: string
  afterMarkdown: string
  changes: Array<{
    type: DocumentAssistantOperation["type"]
    blockId?: string
    before: string
    after: string
  }>
  changedCharacters: number
  affectedBlockCount: number
  structuralChange: boolean
}

export interface DocumentAssistantEditorBridge {
  getSnapshot(): DocumentAssistantSnapshot
  prepareProposal(
    snapshot: DocumentAssistantSnapshot,
    operations: DocumentAssistantOperation[],
    options?: { allowFormattingChanges?: boolean }
  ): PreparedDocumentAssistantProposal
  applyPreparedProposal(proposal: PreparedDocumentAssistantProposal): void
  canUndoPreparedProposal(proposal: PreparedDocumentAssistantProposal): boolean
  undoPreparedProposal(proposal: PreparedDocumentAssistantProposal): boolean
}

export class DocumentAssistantEditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DocumentAssistantEditError"
  }
}

interface BlockRecord {
  node: ProseMirrorNode
  from: number
  to: number
}
interface SnapshotRecord {
  doc: ProseMirrorNode
  blocks: Map<string, BlockRecord>
  selection: { from: number; to: number }
}
interface PreparedRecord {
  original: ProseMirrorNode
  transform: Transform
  appliedAt?: number
  appliedUndoDepth?: number
}
interface Patch {
  from: number
  to: number
  content: Fragment
}
interface TextChange {
  from: number
  to: number
  text: string
}

function fingerprint(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function htmlForNode(node: ProseMirrorNode, wholeDocument = false): string {
  const inertDocument = document.implementation.createHTMLDocument("")
  const root = inertDocument.createElement("div")
  const serializer = DOMSerializer.fromSchema(node.type.schema)
  const options = { document: inertDocument }
  root.append(
    wholeDocument
      ? serializer.serializeFragment(node.content, options)
      : serializer.serializeNode(node, options)
  )
  return root.innerHTML
}

/** Word-level alignment leaves unchanged words (and their individual marks) intact. */
function textChanges(before: string, after: string): TextChange[] {
  if (before === after) return []
  const tokens = (text: string) =>
    text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
  const left = tokens(before)
  const right = tokens(after)
  // An unbounded quadratic diff must never freeze the editing thread.
  if (left.length * right.length > 1_000_000) {
    let start = 0
    while (
      start < before.length &&
      start < after.length &&
      before[start] === after[start]
    )
      start += 1
    let end = before.length
    let afterEnd = after.length
    while (
      end > start &&
      afterEnd > start &&
      before[end - 1] === after[afterEnd - 1]
    ) {
      end -= 1
      afterEnd -= 1
    }
    return [{ from: start, to: end, text: after.slice(start, afterEnd) }]
  }
  const rows = Array.from(
    { length: left.length + 1 },
    () => new Uint32Array(right.length + 1)
  )
  for (let i = left.length - 1; i >= 0; i -= 1)
    for (let j = right.length - 1; j >= 0; j -= 1)
      rows[i]![j] =
        left[i] === right[j]
          ? rows[i + 1]![j + 1]! + 1
          : Math.max(rows[i + 1]![j]!, rows[i]![j + 1]!)
  const changes: TextChange[] = []
  let i = 0
  let j = 0
  let offset = 0
  let pending: TextChange | undefined
  const flush = () => {
    if (pending) changes.push(pending)
    pending = undefined
  }
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      flush()
      offset += left[i++]!.length
      j += 1
    } else if (
      j < right.length &&
      (i === left.length || rows[i]![j + 1]! >= rows[i + 1]![j]!)
    ) {
      pending ??= { from: offset, to: offset, text: "" }
      pending.text += right[j++]!
    } else {
      pending ??= { from: offset, to: offset, text: "" }
      offset += left[i++]!.length
      pending.to = offset
    }
  }
  flush()
  return changes
}

function textPatches(
  doc: ProseMirrorNode,
  from: number,
  before: string,
  after: string
): Patch[] {
  return textChanges(before, after).map((change) => {
    const start = from + change.from
    const end = from + change.to
    let marks: readonly Mark[] | undefined
    let incompatibleMarks = false
    if (end > start)
      doc.nodesBetween(start, end, (node) => {
        if (!node.isText) return
        if (marks && !Mark.sameSet(marks, node.marks)) incompatibleMarks = true
        marks ??= node.marks
      })
    if (incompatibleMarks && change.text)
      throw new DocumentAssistantEditError(
        "This edit crosses different text formatting. Ask for smaller changes so the original formatting can be preserved."
      )
    marks ??= doc.resolve(start).marks()
    const parent = doc.resolve(start).parent
    const nodes: ProseMirrorNode[] = []
    if (parent.type.spec.code) {
      if (change.text) nodes.push(doc.type.schema.text(change.text, marks))
    } else {
      change.text.split("\n").forEach((line, index) => {
        if (index)
          nodes.push(doc.type.schema.nodes.hardBreak!.create(null, null, marks))
        if (line) nodes.push(doc.type.schema.text(line, marks))
      })
    }
    return { from: start, to: end, content: Fragment.fromArray(nodes) }
  })
}

function exactTextRange(
  block: BlockRecord,
  before: string
): { from: number; to: number } {
  if (!before || !block.node.isTextblock)
    throw new DocumentAssistantEditError(
      "Text edits must target a paragraph, heading, or code block and include the exact original text."
    )
  const runs: Array<{ text: string; from: number }> = []
  let run: { text: string; from: number } | undefined
  block.node.forEach((child, offset) => {
    if (!child.isText) {
      run = undefined
      return
    }
    if (!run) {
      run = { text: "", from: block.from + 1 + offset }
      runs.push(run)
    }
    run.text += child.text ?? ""
  })
  const matches: number[] = []
  for (const item of runs) {
    let index = item.text.indexOf(before)
    while (index !== -1) {
      matches.push(item.from + index)
      index = item.text.indexOf(before, index + 1)
    }
  }
  if (matches.length !== 1)
    throw new DocumentAssistantEditError(
      "The original passage must match exactly once. Ask for a more specific edit."
    )
  return { from: matches[0]!, to: matches[0]! + before.length }
}

function protectedAttributes(node: ProseMirrorNode): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(node.attrs)
      .filter(
        ([, value]) =>
          value !== null &&
          value !== undefined &&
          value !== "" &&
          value !== false
      )
      .sort(([left], [right]) => left.localeCompare(right))
  )
}

function richContentRecord(root: ProseMirrorNode | Fragment): {
  atoms: Map<string, number>
  markedSpans: string[]
  styledBlocks: string[]
} {
  const atoms = new Map<string, number>()
  const markedSpans: string[] = []
  const styledBlocks: string[] = []
  const inspect = (node: ProseMirrorNode) => {
    if (node.isAtom && !node.isText) {
      const key = JSON.stringify(node.toJSON())
      atoms.set(key, (atoms.get(key) ?? 0) + 1)
    }
    if (node.isText && node.marks.length)
      markedSpans.push(
        JSON.stringify([node.text, node.marks.map((mark) => mark.toJSON())])
      )
    const attrs = protectedAttributes(node)
    if (node.isBlock && Object.keys(attrs).length)
      // Bind attributes to their content: retaining one centered paragraph
      // elsewhere must not excuse removing another paragraph's alignment.
      styledBlocks.push(
        JSON.stringify([node.type.name, attrs, node.textContent])
      )
  }
  if ("type" in root) inspect(root)
  root.descendants(inspect)
  return { atoms, markedSpans, styledBlocks }
}

function preservesRichContent(
  original: ProseMirrorNode,
  replacement: Fragment,
  allowFormattingChanges: boolean
): boolean {
  const existing = richContentRecord(original)
  const next = richContentRecord(replacement)
  // Formatting permission never permits dropping an image/reference, including
  // one of several identical embeds. Every original instance must survive.
  if (
    Array.from(existing.atoms).some(
      ([key, count]) => (next.atoms.get(key) ?? 0) < count
    )
  )
    return false
  return (
    allowFormattingChanges ||
    (JSON.stringify(existing.markedSpans) ===
      JSON.stringify(next.markedSpans) &&
      JSON.stringify(existing.styledBlocks) ===
        JSON.stringify(next.styledBlocks))
  )
}

const LIST_ITEMS = new Set(["listItem", "taskItem"])

/**
 * One list item in HTML or Markdown parses as a list of its own, which inside another
 * list is a shape no saved document has. Beside an item it means more items, so this
 * returns those. A list of another kind stays a list of its own; an item without a list
 * around it (`<li>`) takes the kind of the one it joins. Anything else stays as proposed.
 */
function besideListItem(
  content: Fragment,
  proposed: string,
  item: ProseMirrorNode,
  parent: ProseMirrorNode
): Fragment {
  const list = content.childCount === 1 ? content.firstChild! : null
  return LIST_ITEMS.has(item.type.name) &&
    list?.firstChild?.type === item.type &&
    (list.type === parent.type || /^\s*<li[\s>]/i.test(proposed))
    ? list.content
    : content
}

/** The bridge keeps private immutable model snapshots. AI output never mutates a draft. */
export function createDocumentAssistantEditorBridge(
  editor: Editor
): DocumentAssistantEditorBridge {
  const snapshots = new WeakMap<DocumentAssistantSnapshot, SnapshotRecord>()
  const prepared = new WeakMap<
    PreparedDocumentAssistantProposal,
    PreparedRecord
  >()
  let documentVersion = 0
  const onTransaction = ({
    transaction,
  }: {
    transaction: { docChanged: boolean }
  }) => {
    if (transaction.docChanged) documentVersion += 1
  }
  editor.on("transaction", onTransaction)
  editor.on("destroy", () => editor.off("transaction", onTransaction))
  const requireEditor = () => {
    if (editor.isDestroyed)
      throw new DocumentAssistantEditError("This document is no longer open.")
  }
  const canUndo = (proposal: PreparedDocumentAssistantProposal): boolean => {
    const record = prepared.get(proposal)
    return (
      !!record &&
      !editor.isDestroyed &&
      editor.isEditable &&
      record.appliedAt === documentVersion &&
      record.appliedUndoDepth === undoDepth(editor.state) &&
      editor.state.doc.eq(record.transform.doc)
    )
  }
  return {
    getSnapshot() {
      requireEditor()
      const doc = editor.state.doc
      const blocks: DocumentAssistantBlock[] = []
      const blockRecords = new Map<string, BlockRecord>()
      doc.descendants((node, from) => {
        if (!node.isBlock) return
        const json = node.toJSON() as JSONContent
        const id = `${node.type.name}-${from}-${fingerprint(JSON.stringify(json))}`
        const to = from + node.nodeSize
        blocks.push({
          id,
          from,
          to,
          type: node.type.name,
          text: node.textBetween(0, node.content.size, "\n", "\uFFFC"),
          html: htmlForNode(node),
          json,
        })
        blockRecords.set(id, { node, from, to })
      })
      const selection = editor.state.selection
      const documentJSON = doc.toJSON() as JSONContent
      const snapshot: DocumentAssistantSnapshot = {
        serializedMarkdown: documentEditorMarkdown(editor),
        documentJSON,
        fingerprint: fingerprint(JSON.stringify(documentJSON)),
        blocks,
        selection: {
          from: selection.from,
          to: selection.to,
          text: selection.empty
            ? ""
            : doc.textBetween(selection.from, selection.to, "\n", "\uFFFC"),
          blockIds: selection.empty
            ? []
            : blocks
                .filter(
                  (block) =>
                    block.from < selection.to && block.to > selection.from
                )
                .map((block) => block.id),
        },
      }
      snapshots.set(snapshot, {
        doc,
        blocks: blockRecords,
        selection: { from: selection.from, to: selection.to },
      })
      return snapshot
    },
    prepareProposal(snapshot, operations, options) {
      requireEditor()
      const source = snapshots.get(snapshot)
      if (!source)
        throw new DocumentAssistantEditError(
          "The document snapshot has expired. Ask again from the open document."
        )
      if (!operations.length || operations.length > 100)
        throw new DocumentAssistantEditError(
          "A proposal must contain between 1 and 100 edits."
        )
      const patches: Patch[] = []
      const changes: PreparedDocumentAssistantProposal["changes"] = []
      const affectedBlocks = new Set<string>()
      let changedCharacters = 0
      const allowFormattingChanges = options?.allowFormattingChanges === true
      // Explicit typography changes always need review, even if the model
      // labels its response as a small correction.
      let structuralChange = allowFormattingChanges
      const selected = source.selection.from !== source.selection.to
      const constrain = (from: number, to: number) => {
        if (
          selected &&
          (from < source.selection.from || to > source.selection.to)
        )
          throw new DocumentAssistantEditError(
            "This proposal changes content outside your selection. Select the whole section or ask for a narrower edit."
          )
      }
      for (const operation of operations) {
        if (operation.type === "append") {
          if (selected)
            throw new DocumentAssistantEditError(
              "Appending content is unavailable while editing a selection."
            )
          const candidate = parseDocumentEditorContent(
            editor,
            operation.content
          )
          const position = source.doc.content.size
          patches.push({
            from: position,
            to: position,
            content: candidate.content,
          })
          changes.push({
            type: operation.type,
            before: "",
            after: operation.content,
          })
          changedCharacters += candidate.textContent.length
          structuralChange = true
          continue
        }
        const block = source.blocks.get(operation.blockId)
        if (!block)
          throw new DocumentAssistantEditError(
            "The proposed edit targets a block that is not in this document."
          )
        affectedBlocks.add(operation.blockId)
        if (operation.type === "replace_text") {
          const range = exactTextRange(block, operation.before)
          constrain(range.from, range.to)
          const replacements = textPatches(
            source.doc,
            range.from,
            operation.before,
            operation.after
          )
          patches.push(...replacements)
          changedCharacters += replacements.reduce(
            (total, patch) =>
              total + patch.to - patch.from + patch.content.size,
            0
          )
          if (operation.after.includes("\n")) structuralChange = true
          changes.push({
            type: operation.type,
            blockId: operation.blockId,
            before: operation.before,
            after: operation.after,
          })
          continue
        }
        // A text selection normally starts inside its first paragraph. Permit a
        // whole-node operation only when it contains all of that node's content.
        constrain(
          block.node.isTextblock ? block.from + 1 : block.from,
          block.node.isTextblock ? block.to - 1 : block.to
        )
        structuralChange = true
        if (operation.type === "delete_block") {
          patches.push({
            from: block.from,
            to: block.to,
            content: Fragment.empty,
          })
          changes.push({
            type: operation.type,
            blockId: operation.blockId,
            before: block.node.textContent,
            after: "",
          })
          changedCharacters += block.node.textContent.length
          continue
        }
        let content = parseDocumentEditorContent(
          editor,
          operation.content
        ).content
        if (operation.type === "replace_block") {
          const replacement =
            content.childCount === 1 ? content.firstChild : null
          const allText = (node: ProseMirrorNode) =>
            node.isTextblock &&
            Array.from({ length: node.childCount }, (_, index) =>
              node.child(index)
            ).every((child) => child.isText)
          const unstyled =
            replacement &&
            allText(replacement) &&
            Array.from({ length: replacement.childCount }, (_, index) =>
              replacement.child(index)
            ).every((child) => child.marks.length === 0)
          if (
            !allowFormattingChanges &&
            replacement &&
            allText(block.node) &&
            unstyled
          ) {
            // Keep the original inline model while changing words; structural
            // intent (e.g. paragraph -> heading) comes from the proposed wrapper.
            const local = new Transform(source.doc)
            for (const patch of textPatches(
              source.doc,
              block.from + 1,
              block.node.textContent,
              replacement.textContent
            ).toReversed())
              local.replaceWith(patch.from, patch.to, patch.content)
            const updated = local.doc.nodeAt(block.from)!
            const preserved = replacement.type.create(
              { ...replacement.attrs, ...block.node.attrs },
              updated.content,
              block.node.marks
            )
            const preservedAttrs = protectedAttributes(preserved)
            if (
              Object.entries(protectedAttributes(block.node)).some(
                ([key, value]) =>
                  JSON.stringify(preservedAttrs[key]) !== JSON.stringify(value)
              )
            )
              throw new DocumentAssistantEditError(
                "This replacement would remove document formatting. Ask for targeted text edits or explicitly request the formatting change."
              )
            content = Fragment.from(preserved)
          } else if (
            !preservesRichContent(block.node, content, allowFormattingChanges)
          ) {
            throw new DocumentAssistantEditError(
              "This replacement would remove formatting or embedded content. Ask for targeted text edits to preserve the original document."
            )
          }
          patches.push({ from: block.from, to: block.to, content })
          changes.push({
            type: operation.type,
            blockId: operation.blockId,
            before: block.node.textContent,
            after: operation.content,
          })
          changedCharacters +=
            block.node.textContent.length +
            content.textBetween(0, content.size).length
        } else {
          content = besideListItem(
            content,
            operation.content,
            block.node,
            source.doc.resolve(block.from).parent
          )
          const position =
            operation.type === "insert_before" ? block.from : block.to
          constrain(position, position)
          patches.push({ from: position, to: position, content })
          changes.push({
            type: operation.type,
            blockId: operation.blockId,
            before: "",
            after: operation.content,
          })
          changedCharacters += content.textBetween(0, content.size).length
        }
      }
      // Adjacent blocks share an insertion boundary. Preserve proposal order
      // for several inserts there instead of treating them as replacing edits.
      const insertions = new Map<number, Patch>()
      const replacements: Patch[] = []
      for (const patch of patches) {
        if (patch.from !== patch.to) replacements.push(patch)
        else {
          const previous = insertions.get(patch.from)
          insertions.set(
            patch.from,
            previous
              ? { ...previous, content: previous.content.append(patch.content) }
              : patch
          )
        }
      }
      const ordered = [...replacements, ...insertions.values()].toSorted(
        (left, right) => right.from - left.from || right.to - left.to
      )
      for (let index = 1; index < ordered.length; index += 1) {
        const later = ordered[index - 1]!
        const earlier = ordered[index]!
        if (
          earlier.to > later.from ||
          (earlier.from === earlier.to &&
            later.from === later.to &&
            earlier.from === later.from)
        )
          throw new DocumentAssistantEditError(
            "The proposed edits overlap. Ask for one coherent revision of this section."
          )
      }
      const transform = new Transform(source.doc)
      for (const patch of ordered)
        transform.replaceWith(patch.from, patch.to, patch.content)
      transform.doc.check()
      if (transform.doc.eq(source.doc))
        throw new DocumentAssistantEditError(
          "This proposal does not change the document."
        )
      const afterMarkdown = serializeDocumentEditorNode(transform.doc, editor)
      // A proposal must survive the same persistence path as a manual edit.
      const roundTrip = parseDocumentEditorContent(editor, afterMarkdown)
      if (!roundTrip.eq(transform.doc))
        throw new DocumentAssistantEditError(
          "This edit contains formatting that cannot be safely saved. Ask for a simpler or more targeted change."
        )
      const proposal: PreparedDocumentAssistantProposal = {
        id: crypto.randomUUID(),
        beforeHTML: htmlForNode(source.doc, true),
        afterHTML: htmlForNode(transform.doc, true),
        beforeMarkdown: snapshot.serializedMarkdown,
        afterMarkdown,
        changes,
        changedCharacters,
        affectedBlockCount: affectedBlocks.size,
        structuralChange,
      }
      prepared.set(proposal, { original: source.doc, transform })
      return proposal
    },
    applyPreparedProposal(proposal) {
      requireEditor()
      if (!editor.isEditable)
        throw new DocumentAssistantEditError(
          "Switch to editing mode to apply this change."
        )
      const record = prepared.get(proposal)
      if (!record || !editor.state.doc.eq(record.original))
        throw new DocumentAssistantEditError(
          "The document changed while this proposal was being prepared. Ask again using your latest draft."
        )
      const transaction = closeHistory(editor.state.tr)
      for (const step of record.transform.steps) transaction.step(step)
      // The transaction maps the user's current selection, without replacing the
      // EditorState or clearing the normal undo/redo stack.
      try {
        editor.view.dispatch(transaction)
        if (!editor.state.doc.eq(record.transform.doc))
          throw new DocumentAssistantEditError(
            editor.state.doc.eq(record.original)
              ? "The editor could not apply this proposal. Your draft is unchanged."
              : "The editor changed this proposal while applying it. Review your document and use Undo if needed."
          )
      } finally {
        // A filter or appended transaction can reject/change the prepared edit.
        // Keep its undo boundary separate from the user's next manual edit.
        editor.view.dispatch(closeHistory(editor.state.tr))
      }
      record.appliedAt = documentVersion
      record.appliedUndoDepth = undoDepth(editor.state)
    },
    canUndoPreparedProposal: canUndo,
    undoPreparedProposal(proposal) {
      if (!canUndo(proposal)) return false
      return undo(editor.state, editor.view.dispatch)
    },
  }
}
