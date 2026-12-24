import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

/** Position of a name among the attachments that share it, from 1. */
export type RepeatedName = { name: string; n: number; total: number }

/** Pasted screenshots are all called "image.png", so a name alone isn't enough. */
export function countRepeatedNames(names: readonly string[]): RepeatedName[] {
  const totals = new Map<string, number>()
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1)
  const seen = new Map<string, number>()
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return { name, n, total: totals.get(name) ?? 1 }
  })
}

const TRAY = "[data-attachment-tray]"
const REMOVE_BUTTON = "[data-attachment-remove]"

/**
 * Focus moves to another remove button, then to the composer, so a key that is
 * still held down would remove the rest and then send the message.
 */
function ignoreHeldKey(): void {
  const stop = () => {
    window.removeEventListener("keydown", onKeyDown, true)
    window.removeEventListener("keyup", stop, true)
    window.removeEventListener("blur", stop)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat) {
      stop()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener("keydown", onKeyDown, true)
  window.addEventListener("keyup", stop, true)
  window.addEventListener("blur", stop)
}

/**
 * Call from a remove button's click, before the attachment is removed. Once the
 * button is gone, focuses the next remove button in the tray, else the previous
 * one, else the composer. Pointer presses are left alone: focusing the composer
 * would open the on-screen keyboard.
 */
export function moveFocusAfterAttachmentRemoval(
  event: MouseEvent,
  composer: () => HTMLElement | null | undefined
): void {
  const pressed = event.currentTarget
  if (event.detail !== 0 || !(pressed instanceof HTMLElement)) return
  const buttons = [
    ...(pressed.closest(TRAY)?.querySelectorAll<HTMLElement>(REMOVE_BUTTON) ??
      []),
  ]
  const index = buttons.indexOf(pressed)
  const neighbours = [
    ...buttons.slice(index + 1),
    ...buttons.slice(0, Math.max(index, 0)).reverse(),
  ]
  ignoreHeldKey()
  holdFocusWhileDropped(
    () => neighbours.find((button) => button.isConnected) ?? composer(),
    { preventScroll: true, windowMs: 1000 }
  )
}
