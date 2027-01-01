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
// People leave "https://" out of addresses that start with "www.". The name
// takes Latin letters only, so text right after it in another script stays out.
const BARE_ADDRESS =
  /\bwww(?:\.[\p{Script=Latin}\d-]+){2,}(?::\d+)?(?:[/?#](?:[^\s<>"`()[\]{}|\\“”‘’«»（）「」、。，；：！？]|\([^\s<>"`()[\]{}|\\]*\))*)?/giu
// Part of an email, a longer name, a path or another kind of address.
const JOINED_BEFORE = /[\p{Script=Latin}\d_@./\\-]$/u
const TRAILING_PUNCTUATION = /[.,;:!?*_~'…]+$/

/** The addresses in order of where they start. One can hold another. */
function findAddresses(text: string) {
  const full = [...text.matchAll(WEB_ADDRESS)].map((match) => {
    const shown = match[0].replace(TRAILING_PUNCTUATION, "")
    return { at: match.index, shown, href: shown }
  })
  const bare = [...text.matchAll(BARE_ADDRESS)]
    .filter(
      ({ index }) =>
        !JOINED_BEFORE.test(text.slice(Math.max(index - 2, 0), index))
    )
    .map((match) => {
      const shown = match[0].replace(TRAILING_PUNCTUATION, "")
      return { at: match.index, shown, href: `https://${shown}` }
    })
  return [...full, ...bare]
    .filter(({ href }) => parseUrl(href))
    .sort((a, b) => a.at - b.at)
}

/**
 * Splits plain text into its web addresses and the text around them: http(s)
 * ones, and those that start with "www.". Joining every `text` gives back the
 * input. No other scheme becomes a link, so text from outside services is safe
 * to pass in.
 */
export function splitTextLinks(text: string): TextPart[] {
  const parts: TextPart[] = []
  let end = 0
  for (const { at, shown, href } of findAddresses(text)) {
    // Part of the address before it, as in "www.a.com/?next=https://b.com".
    if (at < end) continue
    if (at > end) parts.push({ text: text.slice(end, at) })
    parts.push({ text: shown, href })
    end = at + shown.length
  }
  if (end < text.length) parts.push({ text: text.slice(end) })
  return parts
}
