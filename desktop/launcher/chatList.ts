/**
 * Reading the conversations an AI app lists in its sidebar. Pure.
 *
 * These apps share a layout: a column on the left with headings and one wide,
 * pressable row per chat, project or bot. Nothing here is told which app it
 * reads. The names stay on this Mac: they go to the bar and nowhere else.
 */
import { type Frame, parseFrame } from "./messageField"
import type { T3Ref } from "./openChatView"

/** A conversation someone can choose in the bar. */
export interface ListedChat {
  name: string
  /** The heading it is under, such as "Pinned", or "". */
  section: string
  /** Which one it is among those with the same name. */
  nth: number
  project: boolean
  /** The app's own id for it, where it gives one. */
  ref?: T3Ref
}

export interface ChatRow extends ListedChat {
  token: string
  /** Where its picture would be, for a row that leaves room for one. */
  face?: Frame
}

export interface ChatList {
  /** What is open now, or "" when the app does not say. */
  open: string
  /** Where its title is, when that is at the top of the page. */
  title?: Frame
  rows: ChatRow[]
}

const MAX_CHATS = 60
const ROW_ROLES = new Set(["AXButton", "AXLink", "AXRow", "AXCell"])
/** Rows of the app itself. Compared as a whole: a chat can be named anything. */
const NOT_CHATS = new Set(
  `artifacts|chats|codex|connect apps|customize|explore|images|library|more|
  new|new bot|new chat|new project|new session|on-call|plugins|projects|
  projects beta|recents|search|search chats|see all|settings|show less|
  show more|tasks|view all`.split(/\|\s*/)
)
const MORE_BELOW = /^more unreads? (above|below)$/
const OPTIONS = /^More options for (.+)$/
/** What ChatGPT puts on a project, which only folds out its chats. */
const FOLDER = /^Project actions for /
const IN_FOLDER = /^Chats in (.+)$/
/** What an app adds to a name for a screen reader. */
const STATUS =
  /, (running|unread activity|main bot|needs attention|\d+ (threads?|unread|new)\b.*)$/i
const STATUS_ONCE_NAMED = 3

interface Element {
  role: string
  label: string
  value: string
  parent: number
  token: string
  frame: Frame | null
}

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "")

function parse(elements: unknown): Map<number, Element> {
  const all = new Map<number, Element>()
  for (const raw of (Array.isArray(elements) ? elements : []) as Record<
    string,
    unknown
  >[]) {
    const index = Number(raw?.element_index)
    if (!Number.isInteger(index)) continue
    all.set(index, {
      role: str(raw.role),
      label: str(raw.label) || str(raw.title) || str(raw.description),
      value: str(raw.value),
      parent: Number(raw.parent_index ?? -1),
      token: str(raw.element_token),
      frame: parseFrame(raw.frame),
    })
  }
  return all
}

function withoutStatus(label: string) {
  let name = label
  for (let i = 0; i < STATUS_ONCE_NAMED; i++) name = name.replace(STATUS, "")
  return name
}

/** Where the sidebar ends: at its own handle, or a guess without one. */
function sidebarEdge(all: Element[], window: Frame) {
  const handle = all.find(
    ({ role, label, frame }) =>
      role === "AXSplitter" &&
      frame &&
      /sidebar/i.test(label) &&
      frame.x < window.x + window.w / 2
  )
  if (handle) return handle.frame!.x + handle.frame!.w
  const boxes = all.flatMap(({ role, frame }) =>
    role === "AXTextArea" && frame && frame.w > 200 ? [frame.x] : []
  )
  return Math.min(window.x + window.w * 0.35, ...boxes)
}

/** The room beside or above a row's name, away from the row's own edge. */
function faceArea(row: Frame, name: Frame | null | undefined) {
  if (!name) return undefined
  const beside = name.x - row.x
  if (beside >= 36 && row.w > 2 * row.h)
    return { x: row.x + 4, y: row.y + 4, w: beside - 8, h: row.h - 8 }
  const above = name.y - row.y
  return above >= 40
    ? { x: row.x + 8, y: row.y + 8, w: row.w - 16, h: above - 10 }
    : undefined
}

export function readChats(elements: unknown, window: Frame): ChatList {
  const all = parse(elements)
  const list = [...all.values()]
  const edge = sidebarEdge(list, window)
  const inSidebar = (frame: Frame) => frame.x + frame.w <= edge + 4

  const headings = list.filter(
    ({ role, frame }) => role === "AXHeading" && frame && frame.h > 4
  )
  const sections = headings
    .filter(({ frame }) => inSidebar(frame!))
    .sort((a, b) => a.frame!.y - b.frame!.y)

  // Text without a place is only for a screen reader, such as "Pinned chat".
  const firstText = (index: number) =>
    list.find(
      ({ role, parent, frame }) =>
        role === "AXStaticText" && parent === index && frame
    )
  const folders = new Set(
    list.flatMap(({ label, parent }) => (FOLDER.test(label) ? [parent] : []))
  )
  // The menu beside a row carries its exact name.
  const menus = list.flatMap(({ label, frame }) => {
    const name = OPTIONS.exec(label)?.[1]
    return name && frame ? [{ name, y: frame.y + frame.h / 2 }] : []
  })

  let found: (Omit<ChatRow, "nth"> & {
    frame: Frame
    link: boolean
    /** The heading above it, and whether it is in a list under that. */
    under?: Element
    listed: boolean
  })[] = []
  for (const [index, { role, label, parent, token, frame }] of all) {
    if (!ROW_ROLES.has(role) || !label || !token || !frame) continue
    if (!inSidebar(frame) || frame.w < 100 || frame.h < 20) continue
    const holder = all.get(parent)
    if (holder?.role === "AXHeading" || folders.has(index)) continue
    const above = sections.filter((heading) => heading.frame!.y < frame.y)
    // With headings, what comes before the first is the app's own menu.
    if (sections.length > 0 && above.length === 0) continue
    const middle = frame.y + frame.h / 2
    const name =
      menus.find(
        (menu) =>
          Math.abs(menu.y - middle) < frame.h / 2 && label.startsWith(menu.name)
      )?.name ??
      (firstText(index)?.value || withoutStatus(label))
    const plain = name.toLowerCase()
    if (NOT_CHATS.has(plain) || MORE_BELOW.test(plain)) continue
    found.push({
      name: name.slice(0, 200),
      section:
        IN_FOLDER.exec(holder?.label ?? "")?.[1] ?? above.at(-1)?.label ?? "",
      project: role === "AXButton",
      token,
      face: faceArea(frame, firstText(index)?.frame),
      frame,
      link: role === "AXLink",
      under: above.at(-1),
      listed: holder?.role === "AXList",
    })
  }
  // Where a heading has a list, what is below the list is the app's own.
  const withList = new Set(
    found.flatMap(({ under, listed }) => (under && listed ? [under] : []))
  )
  found = found.filter(
    ({ under, listed }) => listed || !under || !withList.has(under)
  )
  // Grok Bot says where the name is only on a tile that has a badge.
  for (const row of found) {
    const { frame } = row
    if (row.face || frame.h < 100 || Math.abs(frame.w / frame.h - 1) > 0.3)
      continue
    const like = found.find(
      (other) =>
        other.face &&
        Math.abs(other.frame.w - frame.w) < 4 &&
        Math.abs(other.frame.h - frame.h) < 4
    )
    row.face = like
      ? {
          ...like.face!,
          x: like.face!.x + frame.x - like.frame.x,
          y: like.face!.y + frame.y - like.frame.y,
        }
      : { x: frame.x + 8, y: frame.y + 8, w: frame.w - 16, h: frame.h * 0.7 }
  }
  // Claude makes a chat a link and a project a button.
  const mixed = found.some(({ link }) => link)
  const seen = new Map<string, number>()
  const rows = found
    .sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x)
    .slice(0, MAX_CHATS)
    .map(({ name, section, project, token, face }): ChatRow => {
      const nth = seen.get(name) ?? 0
      seen.set(name, nth + 1)
      return { name, section, project: mixed && project, token, face, nth }
    })

  // The title at the top of the page, or else the page's or the window's own.
  // Below a bar at the top, a heading is part of the conversation.
  const bar = list.find(
    ({ role, frame }) =>
      role === "AXToolbar" &&
      frame &&
      frame.x >= edge - 40 &&
      frame.y < window.y + 20
  )?.frame
  const under = bar ? bar.y + bar.h : window.y + window.h * 0.12
  const top = headings
    .filter(({ frame, label }) => label && frame!.x >= edge - 4)
    .filter(({ frame }) => frame!.y < under)
    .sort((a, b) => a.frame!.y - b.frame!.y || a.frame!.x - b.frame!.x)[0]
  if (top) return { open: top.label, title: top.frame!, rows }
  const titles = list.flatMap(({ role, label, frame }) =>
    role === "AXWindow" ||
    (role === "AXWebArea" && frame && frame.w > window.w * 0.9)
      ? [label]
      : []
  )
  // The open one can be scrolled out of the list, which leaves it no place.
  const names = [
    ...rows.map(({ name }) => name),
    ...list.flatMap(({ role, label, frame, parent }) =>
      ROW_ROLES.has(role) && !frame && all.get(parent)?.role === "AXList"
        ? [label]
        : []
    ),
  ]
  const named = names.find(
    (name) =>
      name &&
      !NOT_CHATS.has(name.toLowerCase()) &&
      titles.some(
        (title) =>
          title === name ||
          title.startsWith(`${name} — `) ||
          title.startsWith(`${name} - `)
      )
  )
  return { open: named ?? "", rows }
}

export const findChat = (
  list: ChatList,
  chat: ListedChat
): ChatRow | undefined =>
  list.rows.find((row) => row.name === chat.name && row.nth === chat.nth)

/** Open already, and no other chat has the same name. */
export const isOpen = (list: ChatList, chat: ListedChat) =>
  list.open === chat.name &&
  list.rows.filter((row) => row.name === chat.name).length <= 1
