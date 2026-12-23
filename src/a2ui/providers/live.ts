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
import { matchSetting, settingsCard } from "./settings"
import { findSetting } from "../settings/registry"

export interface LiveCard {
  card: GenUICardValue
  /** The assistant's prose alongside the card. */
  text: string
}

/**
 * Async so a provider can FETCH what it needs before answering. A job-detail
 * card needs that job's artifacts and events, and a sync-only contract is why
 * that card sat unwired: it could be built but never populated.
 */
export type CardProvider = (
  prompt: string
) => LiveCard | null | Promise<LiveCard | null>

const providers = new Set<CardProvider>()

/**
 * Providers that need no app state, registered once at module load.
 *
 * A settings card is built entirely from the registry — the live value is read
 * at render — so it needs no hook and must not depend on a component being
 * mounted somewhere.
 */
const staticProviders: CardProvider[] = [
  // An enumerable setting the card can CHANGE wins: "set it to light mode"
  // should hand you the control, not a link to the Interface tab.
  (prompt) => {
    const key = matchSetting(prompt)
    if (!key) return null
    const card = settingsCard(key)
    return card ? { card, text: `Here's ${card.title.toLowerCase()}.` } : null
  },
  // Everything else the app can do: every Settings tab and every curated
  // capability, from the same prose catalogue the capability manifest uses.
  // The catalogue (about 90 KB with the manifest) loads the first time a
  // prompt is an app-control request, not with the composer (DITTO-2802).
  async (prompt) => {
    let catalogue: typeof import("./capabilities")
    try {
      catalogue = await import("./capabilities")
    } catch (error) {
      // No card: the prompt goes to the conversation backend as usual.
      console.warn("[cards] capability catalogue unavailable", error)
      return null
    }
    const { capabilityCard, matchTopic } = catalogue
    const topic = matchTopic(prompt)
    if (!topic) return null
    return { card: capabilityCard(topic), text: `Here's ${topic.title}.` }
  },
]

/** Register while mounted. Returns the disposer — always call it on cleanup. */
export function registerCardProvider(provider: CardProvider): () => void {
  providers.add(provider)
  return () => providers.delete(provider)
}

/** Only explicit app-control requests may bypass the conversation backend. */
export function isLocalCardRequest(prompt: string): boolean {
  const text = prompt
    .toLowerCase()
    .trim()
    .replace(/[?.!]+$/, "")
    .replace(/^(?:please |can you )/, "")
  if (/\b(?:and|then|also|after|before|while)\b/.test(text)) return false
  if (/^(?:show|open) (?:me )?(?:my |the )?[a-z -]+ settings$/.test(text))
    return true
  if (
    /^(?:show (?:me )?(?:my )?(?:tasks|running tasks|task status|task usage)|what(?:'s| is) running|what (?:needs me|is waiting on me)(?: right now)?|how much did my tasks cost|my tasks|task status)$/.test(
      text
    )
  )
    return true
  if (
    /^(?:show (?:me )?(?:the )?(?:details|status|files) (?:for|of)|what happened (?:with|to)) (?:my )?(?:task|run) [a-z0-9 -]+$/.test(
      text
    )
  )
    return true
  const key = matchSetting(text)
  const setting = key ? findSetting(key) : undefined
  if (!setting) return false
  const targets = [setting.key.replace(/_/g, " "), setting.label.toLowerCase()]
  const nouns = targets.flatMap((target) => [
    target,
    `the ${target}`,
    `my ${target}`,
    `ditto's ${target}`,
  ])
  const values = setting.options
    .flatMap((option) =>
      [option.value, option.label].map((value) => value.toLowerCase())
    )
    .flatMap((value) => [
      value,
      `${value} mode`,
      `${value} theme`,
      `${value} font`,
    ])
  const verbs = ["set", "change", "switch", "adjust", "use", "make", "turn"]
  return verbs.some(
    (verb) =>
      nouns.some((noun) => text === `${verb} ${noun}`) ||
      values.some(
        (value) =>
          text === `${verb} ${value}` ||
          text === `${verb} to ${value}` ||
          [...nouns, "it"].some(
            (noun) => text === `${verb} ${noun} to ${value}`
          )
      )
  )
}

/**
 * First provider with a real answer wins. Registration order is not meaningful,
 * so providers must not overlap on intent — each owns its own vocabulary.
 */
export async function provideCard(prompt: string): Promise<LiveCard | null> {
  if (!isLocalCardRequest(prompt)) return null
  // Mounted providers first: they carry live app state and should win over a
  // static match.
  for (const provider of [...providers, ...staticProviders]) {
    const result = await provider(prompt)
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
