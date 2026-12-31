/**
 * Finding the box a chat app's messages are written in. Pure.
 *
 * What is remembered, and what is sent to have a box picked, describes the box
 * and never what is in it. Labels often name a contact or a channel, so only
 * words from a fixed list are kept.
 */

export interface Frame {
  x: number
  y: number
  w: number
  h: number
}

/** A text box, as Ditto's computer use driver reports it. */
export interface Field {
  token: string
  role: string
  /** Label words that name nobody. */
  label: string
  /** The app's own id for it, when it has one. */
  id: string
  focused: boolean
  /** Share of the window, from its top left corner. */
  at: Frame
  value: string
  /** What the app calls it. Never kept, and never sent anywhere. */
  name: string
}

/** Enough to know the same box again after the app restarts or updates. */
export interface KnownField {
  role: string
  label: string
  id: string
  /** Where its lower edge was. */
  bottom: number
}

/** What the backend is told about a box. */
export interface FieldDescription {
  role: string
  label: string
  focused: boolean
  left: number
  top: number
  width: number
  height: number
}

/** The backend takes no more than this. */
const MAX_FIELDS = 12
const ROLES = new Set(["AXTextArea", "AXTextField", "AXComboBox"])
const SEARCHES = /\b(search|filter|find|url)\b/
const LABEL_WORDS = new Set(
  `a address an anything ask box channel chat comment compose conversation
  description edit email emoji enter field filter find follow for gif go here in
  input jump message name new note prompt reply rename search send subject task
  text the thread title to topic type up url with write your`.split(/\s+/)
)

const str = (value: unknown) => (typeof value === "string" ? value : "")
const round = (value: number) => Math.round(value * 100) / 100

const cleanLabel = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => LABEL_WORDS.has(word))
    .slice(0, 12)
    .join(" ")

export function parseFrame(value: unknown): Frame | null {
  const raw = (value ?? {}) as Record<string, unknown>
  // Number() alone reads null and "" as 0.
  const number = (given: unknown) =>
    typeof given === "number" || (typeof given === "string" && given.trim())
      ? Number(given)
      : NaN
  const frame = {
    x: number(raw.x),
    y: number(raw.y),
    w: number(raw.w ?? raw.width),
    h: number(raw.h ?? raw.height),
  }
  return Object.values(frame).every(Number.isFinite) &&
    frame.w > 0 &&
    frame.h > 0
    ? frame
    : null
}

/** Invisible characters that an empty editor may still hold. */
const BLANK = /^[\s\u200b\ufeff\ufffc]*$/

/** The text boxes of a window that a message could go in, lowest first. */
export function readFields(elements: unknown, window: Frame): Field[] {
  if (!Array.isArray(elements)) return []
  const fields: Field[] = []
  for (const raw of elements as Record<string, unknown>[]) {
    const role = str(raw?.role)
    const token = str(raw?.element_token)
    const frame = parseFrame(raw?.frame)
    if (!ROLES.has(role) || !token || !frame) continue
    if (/secure|password/i.test(str(raw.subrole))) continue
    const at = {
      x: (frame.x - window.x) / window.w,
      y: (frame.y - window.y) / window.h,
      w: frame.w / window.w,
      h: frame.h / window.h,
    }
    // Scrolled out of view, or too small to write in.
    if (frame.w < 80 || frame.h < 8 || at.x + at.w < 0 || at.x > 1 || at.y > 1)
      continue
    if (at.y + at.h < 0) continue
    const names = [raw.label, raw.title, raw.description, raw.placeholder].map(
      str
    )
    const label = cleanLabel(names.find(Boolean) ?? "")
    if (SEARCHES.test(label)) continue
    const value = str(raw.value)
    fields.push({
      token,
      role,
      label,
      id: str(raw.automation_id).slice(0, 200),
      focused: raw.focused === true,
      at,
      name: names.find(Boolean) ?? "",
      // Some boxes report their placeholder as their text.
      value: BLANK.test(value) || names.includes(value.trim()) ? "" : value,
    })
  }
  return fields
    .sort((a, b) => b.at.y + b.at.h - (a.at.y + a.at.h))
    .slice(0, MAX_FIELDS)
}

export const describeField = (field: Field): FieldDescription => ({
  role: field.role,
  label: field.label,
  focused: field.focused,
  left: round(field.at.x),
  top: round(field.at.y),
  width: round(field.at.w),
  height: round(field.at.h),
})

export const knownField = (field: Field): KnownField => ({
  role: field.role,
  label: field.label,
  id: field.id,
  bottom: round(field.at.y + field.at.h),
})

/**
 * The remembered box, or null when none or more than one fits: a thread's box
 * looks like the channel's, and only a fresh look can tell them apart.
 */
export function findKnown(
  fields: readonly Field[],
  known: KnownField | undefined
): Field | null {
  if (!known) return null
  const same = fields.filter(
    (field) =>
      field.role === known.role &&
      field.label === known.label &&
      // Without a label only its place says that it is the same one.
      (field.label !== "" ||
        Math.abs(field.at.y + field.at.h - known.bottom) < 0.2)
  )
  const byId = known.id ? same.filter((field) => field.id === known.id) : []
  // Without a label, another box could have taken its place.
  const sure = known.label !== "" || !known.id
  if (sure && same.length === 1) return same[0]
  return byId.length === 1 ? byId[0] : null
}

const WRITES =
  /\b(ask|chat|comment|compose|follow|message|prompt|reply|write)\b/
const RENAMES = /\b(edit|name|rename|subject|title|topic)\b/

/** Whether the box says that it takes messages. */
export const takesMessages = (field: Field) =>
  WRITES.test(field.label) && !RENAMES.test(field.label)

/** The same box in a newer look at the same window. It may have grown. */
export function findAgain(
  fields: readonly Field[],
  field: Field
): Field | null {
  const off = (other: Field) =>
    Math.abs(other.at.x - field.at.x) +
    Math.abs(other.at.y + other.at.h - (field.at.y + field.at.h))
  const near = fields
    .filter((other) => other.role === field.role && off(other) < 0.15)
    .sort((a, b) => off(a) - off(b))
  return near[0] ?? null
}

/** Letters only: a box may turn "- " or "1." into a real list. */
const letters = (text: string) => (text.match(/\p{L}/gu) ?? []).join("")

/** Whether this box shows the start of the message. */
export const holds = (field: Field, text: string) =>
  field.value !== "" &&
  letters(field.value).includes(letters(text.slice(0, 200)).slice(0, 40))

/** Whether this message is all that is in the box. */
export const holdsOnly = (field: Field, text: string) =>
  letters(text)
    ? letters(field.value) === letters(text)
    : field.value.trim() === text.trim()

export function parseKnownField(value: unknown): KnownField | null {
  const row = (value ?? {}) as Partial<Record<keyof KnownField, unknown>>
  return typeof row.role === "string" &&
    ROLES.has(row.role) &&
    typeof row.label === "string" &&
    typeof row.id === "string" &&
    Number.isFinite(row.bottom)
    ? {
        role: row.role,
        label: row.label,
        id: row.id,
        bottom: row.bottom as number,
      }
    : null
}

const AROUND = { side: 40, above: 220, below: 90 }

/** What an app calls the button that takes an attached file away again. */
const REMOVES = /^(clear|delete|discard|dismiss|remove)\b/i

/** The pictures and buttons of a window, and which are around a message box. */
export interface Surroundings {
  /** How often each is in the whole window. */
  all: Map<string, number>
  near: string[]
  /** Something close to the box is still loading. */
  loading: boolean
}

export function surroundings(
  elements: unknown,
  window: Frame,
  field: Field
): Surroundings {
  const left = window.x + field.at.x * window.w - AROUND.side
  const right = left + field.at.w * window.w + 2 * AROUND.side
  const top = window.y + field.at.y * window.h - AROUND.above
  const bottom = window.y + (field.at.y + field.at.h) * window.h + AROUND.below
  const all = new Map<string, number>()
  const near: string[] = []
  let loading = false
  for (const row of (Array.isArray(elements) ? elements : []) as Record<
    string,
    unknown
  >[]) {
    const frame = parseFrame(row?.frame)
    if (!frame) continue
    const x = frame.x + frame.w / 2
    const y = frame.y + frame.h / 2
    const close = x >= left && x <= right && y >= top && y <= bottom
    if (row.role === "AXImage" || row.role === "AXButton") {
      const what = `${row.role} ${str(row.label)}`
      all.set(what, (all.get(what) ?? 0) + 1)
      if (close) near.push(what)
    }
    if (
      close &&
      (row.role === "AXProgressIndicator" || row.role === "AXBusyIndicator")
    )
      loading = true
  }
  return { all, near, loading }
}

/**
 * Whether something came up around the box that the window didn't have before.
 * The box grows as a picture lands, so buttons of the chat itself move in and
 * out of its surroundings.
 */
export const attachedSince = (before: Surroundings, after: Surroundings) =>
  after.near.some(
    (what) => (after.all.get(what) ?? 0) > (before.all.get(what) ?? 0)
  )

/** How many files the box holds, as far as the app lets on. */
export const attachments = ({ near }: Surroundings) =>
  near.filter((what) => REMOVES.test(what.replace(/^\S+ /, ""))).length
