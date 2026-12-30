import { isSafeLinkHref } from "@/components/MarkdownRenderer"
import { parseUrl } from "@/lib/parseUrl"

const emailAddress = /^[^\s@/:?#]+@[^\s@/:?#]+\.[^\s@/:?#]+$/

/**
 * The address to save for what someone typed into a Link field, or undefined
 * when it isn't one Ditto can link to. People leave out `https://`, and the
 * browser would then look for the address inside Ditto.
 */
export function typedLinkHref(typed: string): string | undefined {
  const text = typed.trim()
  if (!text) return undefined
  // A full address, or one that is relative on purpose.
  if (/^(?:https?:\/\/|mailto:)/i.test(text))
    return parseUrl(text) && isSafeLinkHref(text) ? text : undefined
  if (/^(?:[/#?]|\.\.?\/)/.test(text))
    return isSafeLinkHref(text) ? text : undefined
  if (emailAddress.test(text)) return `mailto:${text}`
  // Anything else has to be a web address: "example.com:8080/page", but not
  // "javascript:…" or a lone word.
  const href = `https://${text}`
  const host = text.split(/[/?#]/, 1)[0]
  if (!/^[^\s:@]+\.[^\s:@]+(?::\d+)?$/i.test(host)) return undefined
  return parseUrl(href) && isSafeLinkHref(href) ? href : undefined
}
