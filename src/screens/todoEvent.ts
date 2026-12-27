import type { TodoEvent } from "@/api/todos"
import { msg } from "@/i18n"

type Translate = (text: string, vars?: Record<string, string>) => string

const STATUS_LABELS = new Map([
  ["open", msg("To Do")],
  ["doing", msg("In Progress")],
  ["done", msg("Done")],
  ["dropped", msg("Won’t do")],
])

export const PRIORITY_LABELS: Record<number, string> = {
  1: msg("Highest"),
  2: msg("High"),
  3: msg("Medium"),
  4: msg("Low"),
  5: msg("Lowest"),
}

/** "Dec 24, 2026, 12:39 AM" in the viewer's language and timezone. */
export function todoEventTime(value?: string): string | undefined {
  if (!value || !Number.isFinite(Date.parse(value))) return
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

/**
 * Who made a change, or undefined when the event doesn't record it. Never the
 * raw account ID: an actor without a name reads as "Someone".
 */
export function todoEventActor(
  event: TodoEvent,
  viewerUid: string | undefined,
  t: Translate
): string | undefined {
  if (event.actorUid) {
    if (event.actorUid === viewerUid) return t(msg("You"))
    return event.actorName || t(msg("Someone"))
  }
  // Ditto adds these itself, from a saved memory.
  if (event.field === "created" && event.to === "extracted") return "Ditto"
}

/**
 * What changed, in words that read after any actor's name. The backend's
 * todo_events trigger and board audit write these fields; one added later gets
 * the last line rather than its raw name.
 */
export function todoEventText(event: TodoEvent, t: Translate): string {
  const { field, from = "", to = "" } = event
  const status = (value: string) => {
    const label = STATUS_LABELS.get(value)
    return label ? t(label) : value
  }
  const priority = (value: string) => {
    const label = PRIORITY_LABELS[Number(value)]
    return label ? t(label) : value
  }
  switch (field) {
    case "created":
      if (to === "extracted") return t(msg("Found this to-do in a memory"))
      if (to === "agent") return t(msg("Created this to-do with an agent"))
      return t(msg("Created this to-do"))
    case "status":
      return t(msg("Changed status from {{from}} to {{to}}"), {
        from: status(from),
        to: status(to),
      })
    case "priority":
      return t(msg("Changed priority from {{from}} to {{to}}"), {
        from: priority(from),
        to: priority(to),
      })
    case "project":
      return t(msg("Changed the key from {{from}} to {{to}}"), { from, to })
    // The event keeps the server's calendar day, which can differ from the day
    // the card shows, so the dates are left out.
    case "due":
      if (!from) return t(msg("Set the due date"))
      if (!to) return t(msg("Removed the due date"))
      return t(msg("Changed the due date"))
    // Parents are recorded by internal ID only.
    case "parent":
      if (!from) return t(msg("Added a parent to-do"))
      if (!to) return t(msg("Removed the parent to-do"))
      return t(msg("Changed the parent to-do"))
    // The text is private, so the event never holds the old or new words.
    case "title":
      return t(msg("Edited the title"))
    case "notes":
      return t(msg("Edited the description"))
    case "title_and_notes":
      return t(msg("Edited the title and description"))
    default:
      return t(msg("Updated this to-do"))
  }
}
