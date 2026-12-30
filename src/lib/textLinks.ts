import { parseUrl } from "@/lib/parseUrl"

export interface TextPart {
  text: string
  /** Set when this part is a web address. */
  href?: string
}

// Stops at spaces, quotes and brackets around an address, and at the "|" and
// "{" of Jira markup. A balanced "(...)" inside an address belongs to it.
const WEB_ADDRESS =
  /\bhttps?:\/\/(?:[^\s<>"`()[\]{}|\\“”‘’«»（）「」、。，；：！？]|\([^\s<>"`()[\]{}|\\]*\))+/gi
const TRAILING_PUNCTUATION = /[.,;:!?*_~'…]+$/

/**
 * Splits plain text into its http(s) addresses and the text around them.
 * Joining every `text` gives back the input. No other scheme becomes a link,
 * so text from outside services is safe to pass in.
 */
export function splitTextLinks(text: string): TextPart[] {
  const parts: TextPart[] = []
  let end = 0
  for (const match of text.matchAll(WEB_ADDRESS)) {
    const href = match[0].replace(TRAILING_PUNCTUATION, "")
    if (!parseUrl(href)) continue
    if (match.index > end) parts.push({ text: text.slice(end, match.index) })
    parts.push({ text: href, href })
    end = match.index + href.length
  }
  if (end < text.length) parts.push({ text: text.slice(end) })
  return parts
}
