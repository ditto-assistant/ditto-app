import type { Editor } from "@tiptap/core"
import type { Node as DocumentNode, Mark } from "@tiptap/pm/model"

export type ToggleState = boolean | "mixed"
interface Sample {
  paragraph: number
  font: string
  size: number
  alignment: string
  lineHeight: string
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  bulletList: boolean
  orderedList: boolean
  blockquote: boolean
}
const same = <T>(values: T[]): T | "mixed" =>
  values.every((value) => value === values[0]) ? values[0] : "mixed"

/** Read actual selected text runs; never claim the first run represents a mixed selection. */
export function documentToolbarState(editor: Editor) {
  const { doc, selection, storedMarks } = editor.state
  const samples: Sample[] = []
  const read = (position: number, marks: readonly Mark[]) => {
    const resolved = doc.resolve(position)
    const blocks: DocumentNode[] = []
    for (let depth = 1; depth <= resolved.depth; depth++)
      blocks.push(resolved.node(depth))
    const block = [...blocks].reverse().find((node) => node.isTextblock)
    const dom = editor.view.domAtPos(position)
    const node =
      dom.node instanceof Element &&
      dom.node.childNodes[dom.offset]?.nodeType === Node.TEXT_NODE
        ? dom.node.childNodes[dom.offset]
        : dom.node
    const element = node instanceof Element ? node : node.parentElement
    const computed = element ? getComputedStyle(element) : null
    const textStyle =
      marks.find((mark) => mark.type.name === "textStyle")?.attrs ?? {}
    const markedSize = String(textStyle.fontSize ?? "")
    // em/rem/% are lengths relative to surrounding text, not pixels. The DOM
    // has already resolved them, including inherited heading sizes.
    const px = /px$/.test(markedSize)
      ? Number.parseFloat(markedSize)
      : Number.parseFloat(computed?.fontSize ?? "") || 16
    const points = /pt$/.test(markedSize)
      ? Number.parseFloat(markedSize)
      : px * 0.75
    const has = (name: string) => marks.some((mark) => mark.type.name === name)
    samples.push({
      paragraph: block?.type.name === "heading" ? Number(block.attrs.level) : 0,
      font: String(textStyle.fontFamily || computed?.fontFamily || "Arial")
        .replace(/["']/g, "")
        .split(",")[0]
        .trim(),
      size: Math.round(points * 100) / 100,
      alignment: String(block?.attrs.textAlign || "left"),
      lineHeight: String(block?.attrs.lineHeight || "default"),
      bold: has("bold"),
      italic: has("italic"),
      underline: has("underline"),
      strike: has("strike"),
      bulletList: blocks.some((node) => node.type.name === "bulletList"),
      orderedList: blocks.some((node) => node.type.name === "orderedList"),
      blockquote: blocks.some((node) => node.type.name === "blockquote"),
    })
  }
  if (selection.empty)
    read(selection.from, storedMarks ?? selection.$from.marks())
  else {
    for (const range of selection.ranges) {
      doc.nodesBetween(range.$from.pos, range.$to.pos, (node, position) => {
        if (
          node.isText &&
          Math.min(position + node.nodeSize, range.$to.pos) >
            Math.max(position, range.$from.pos)
        )
          read(Math.max(position, range.$from.pos), node.marks)
      })
    }
  }
  if (!samples.length)
    read(selection.from, storedMarks ?? selection.$from.marks())
  const value = <K extends keyof Sample>(key: K) =>
    same(samples.map((sample) => sample[key]))
  return {
    paragraph: value("paragraph"),
    font: value("font"),
    size: value("size"),
    alignment: value("alignment"),
    lineHeight: value("lineHeight"),
    bold: value("bold"),
    italic: value("italic"),
    underline: value("underline"),
    strike: value("strike"),
    bulletList: value("bulletList"),
    orderedList: value("orderedList"),
    blockquote: value("blockquote"),
  }
}
