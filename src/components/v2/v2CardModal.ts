import { createSignal } from "solid-js"

/**
 * Which Gen UI card is open as a modal over the chat feed. Cards stopped
 * being a full-screen deck (Aug 28 redesign): a chip, a notification row, or
 * a provenance chip opens the one card it points at, right here.
 */
const [openCardID, setOpenCardID] = createSignal("")

export const v2OpenCardModalID = openCardID

export function openV2CardModal(cardId: string): void {
  if (!cardId) return
  setOpenCardID(cardId)
}

export function closeV2CardModal(): void {
  setOpenCardID("")
}
