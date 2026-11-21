import { type HomeTurnRecord, parseHomeTurnRecord } from "@/lib/homeSession"

/**
 * The cards of a Home turn in Main's chat (DITTO-3053): a `ditto_card` part
 * whose content is `{kind: "home_panels", data}`, `data` being the turn as
 * Home stores it. Null for any other card or a malformed one, in which case
 * the turn's text part is drawn instead.
 */
export function homeTurnCardRecord(content: string): HomeTurnRecord | null {
  let card: unknown
  try {
    card = JSON.parse(content)
  } catch {
    return null
  }
  if (
    !card ||
    typeof card !== "object" ||
    (card as { kind?: unknown }).kind !== "home_panels"
  )
    return null
  return parseHomeTurnRecord((card as { data?: unknown }).data)
}
