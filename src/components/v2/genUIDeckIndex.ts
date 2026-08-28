import {
  selectV2Card,
  showV2AttentionCards,
  showV2Cards,
} from "@/components/v2/v2CardSurfaceState"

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
 * Open the drawer on a specific card. Selecting a dismissed card un-dismisses
 * it (the deck watches the selection), so a chip tap always lands on a live,
 * answerable card rather than an empty drawer. Falls back to just opening the
 * drawer when the card is no longer in this conversation.
 */
export function reviveV2GenUICard(uiId: string): void {
  const deckId = uiId ? deckCardIdForUI(uiId) : undefined
  if (deckId) {
    // showV2AttentionCards clears the selection as it opens — that is its
    // job for the generic entry point — so a targeted revive must select
    // and then open through showV2Cards, which leaves the selection alone.
    selectV2Card(deckId)
    showV2Cards()
    return
  }
  showV2AttentionCards()
}

/** Test-only reset. */
export function clearGenUIDeckIndex(): void {
  deckIdByUI.clear()
  titleByUI.clear()
}
