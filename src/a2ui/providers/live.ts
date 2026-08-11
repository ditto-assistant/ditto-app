/**
 * The live card providers.
 *
 * A provider answers "can I build a card for what the user just asked?" from
 * REAL app state. The message path is a plain module with no access to Solid
 * context, so components register their provider here while mounted and it is
 * consulted at send time.
 *
 * Deliberately narrow: a provider returns `null` unless it both recognises the
 * intent AND has something real to show. No jobs means no task card, which is
 * the correct answer to "what's running?" when nothing is.
 */

import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"

export interface LiveCard {
  card: GenUICardValue
  /** The assistant's prose alongside the card. */
  text: string
}

export type CardProvider = (prompt: string) => LiveCard | null

const providers = new Set<CardProvider>()

/** Register while mounted. Returns the disposer — always call it on cleanup. */
export function registerCardProvider(provider: CardProvider): () => void {
  providers.add(provider)
  return () => providers.delete(provider)
}

/**
 * First provider with a real answer wins. Registration order is not meaningful,
 * so providers must not overlap on intent — each owns its own vocabulary.
 */
export function provideCard(prompt: string): LiveCard | null {
  for (const provider of providers) {
    const result = provider(prompt)
    if (result) return result
  }
  return null
}

/** Test seam. */
export function clearCardProviders() {
  providers.clear()
}

/** Shared intent matching, so providers agree on what counts as a request. */
export function mentions(prompt: string, ...words: string[]): boolean {
  const text = prompt.toLowerCase()
  return words.some((word) => text.includes(word))
}
