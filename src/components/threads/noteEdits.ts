import { createSignal, flush } from "solid-js"
import type { ThoughtTrainSeedItem } from "@/api/sessions"
import { isComposingKey } from "@/lib/isComposingKey"

const LABEL_LENGTH = 50

/** What a note says. Notes saved by an agent keep all of it in the label. */
export const noteItemText = (item: ThoughtTrainSeedItem) =>
  item.content || item.label

export function createNoteItem(text: string): ThoughtTrainSeedItem {
  return {
    type: "note",
    referenceId: crypto.randomUUID(),
    label: text.slice(0, LABEL_LENGTH),
    content: text,
  }
}

/**
 * The same note with new text. A label that isn't the start of the text, such
 * as "Safety rule", stays; a note with only a label keeps only a label.
 */
export function withNoteText(
  item: ThoughtTrainSeedItem,
  text: string
): ThoughtTrainSeedItem {
  if (text === noteItemText(item).trim()) return item
  if (!item.content) return { ...item, label: text }
  const ownLabel = item.label !== item.content.slice(0, LABEL_LENGTH)
  return {
    ...item,
    label: ownLabel ? item.label : text.slice(0, LABEL_LENGTH),
    content: text,
  }
}

/**
 * Escape in an open note leaves only that note. The window closes on an Escape
 * nobody has handled, so this one is marked as handled.
 */
export function onNoteEscape(event: KeyboardEvent, cancel: () => void) {
  if (event.key !== "Escape" || isComposingKey(event)) return
  event.preventDefault()
  if (!event.repeat) cancel()
}

/** Holding the Escape that closed a note doesn't go on to close the window. */
export function ignoreHeldEscape(event: KeyboardEvent) {
  if (event.repeat && event.key === "Escape") event.preventDefault()
}

/** The added notes that are open for editing, with the text typed so far. */
export function createNoteEdits() {
  const [edits, setEdits] = createSignal<ReadonlyMap<string, string>>(new Map())
  const [refused, setRefused] = createSignal<readonly string[]>([])
  const text = (id: string) => edits().get(id)
  const isBlank = (id: string) => text(id)?.trim() === ""
  const set = (id: string, value: string) =>
    setEdits((previous) => new Map(previous).set(id, value))

  return {
    /** The typed text, or undefined while the note isn't being edited. */
    text,
    set,
    start: (item: ThoughtTrainSeedItem) =>
      set(item.referenceId, noteItemText(item)),
    /** Whether finishing was refused because nothing is written. */
    isRefused: (id: string) => refused().includes(id) && isBlank(id),
    /** The note as it is with its typed text. */
    applied: (item: ThoughtTrainSeedItem) => {
      const typed = text(item.referenceId)?.trim()
      return typed ? withNoteText(item, typed) : item
    },
    /**
     * Closes the edits of these notes. Returns the notes with their new text,
     * or the id of the first blank one, which keeps everything open.
     */
    finish: (
      items: readonly ThoughtTrainSeedItem[]
    ): { notes: Map<string, ThoughtTrainSeedItem> } | { blankId: string } => {
      const open = items.filter((item) => edits().has(item.referenceId))
      const checked = new Set(open.map((item) => item.referenceId))
      const blank = [...checked].filter(isBlank)
      // Done validates one note. Keep warnings on other unfinished edits.
      setRefused((previous) => [
        ...previous.filter((id) => !checked.has(id)),
        ...blank,
      ])
      if (blank.length > 0) {
        flush()
        return { blankId: blank[0]! }
      }
      const notes = new Map(
        open.map((item) => [
          item.referenceId,
          withNoteText(item, edits().get(item.referenceId)!.trim()),
        ])
      )
      setEdits((previous) => {
        const next = new Map(previous)
        for (const id of notes.keys()) next.delete(id)
        return next
      })
      return { notes }
    },
    /** Drops the typed text, so the note stays as it was. */
    cancel: (id: string) => {
      setEdits((previous) => {
        const next = new Map(previous)
        next.delete(id)
        return next
      })
      setRefused((previous) => previous.filter((other) => other !== id))
    },
    reset: () => {
      setEdits(new Map())
      setRefused([])
    },
  }
}
