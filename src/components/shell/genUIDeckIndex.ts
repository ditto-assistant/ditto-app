import { openCardModal } from "@/components/shell/cardModal"
import { toggleNotificationsPopover } from "@/components/notifications/notificationList"

/**
 * uiId → attention-deck card id.
 *
 * Deck ids are message-derived (`message:toolCall:kind`), which nothing
 * outside ChatFeed's collector can reconstruct. The collector registers each
 * gen_ui card here so chat chips and user-bubble provenance can point back at
 * the exact deck slot — including one the user dismissed, which the deck
 * revives when it sees the selection.
 */
const deckIdByUI = new Map<string, string>()
const titleByUI = new Map<string, string>()

export function registerGenUIDeckCard(
  uiId: string,
  deckCardId: string,
  title?: string
): void {
  if (!uiId || !deckCardId) return
  deckIdByUI.set(uiId, deckCardId)
  if (title) titleByUI.set(uiId, title)
}

/**
 * Title for a card by uiId, when it is in the loaded history. Lets a pair
 * whose backend echo has no cardTitle still label its provenance chip.
 */
export function genUICardTitleForUI(uiId: string): string | undefined {
  return titleByUI.get(uiId)
}

export function deckCardIdForUI(uiId: string): string | undefined {
  return deckIdByUI.get(uiId)
}

/**
 * Open a specific card as the Gen UI modal over the conversation. A chip tap
 * always lands on a live, answerable card. When the card is no longer in the
 * loaded history, the notification popover is the closest useful surface.
 */
export function reviveGenUICard(uiId: string): void {
  const deckId = uiId ? deckCardIdForUI(uiId) : undefined
  if (deckId) {
    openCardModal(deckId)
    return
  }
  toggleNotificationsPopover(true)
}

/** Test-only reset. */
export function clearGenUIDeckIndex(): void {
  deckIdByUI.clear()
  titleByUI.clear()
}
