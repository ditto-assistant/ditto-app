import type { ComposerContextMention } from "@/lib/contextMentions"
import { parseDittoLink } from "@/lib/ditto-links"

/**
 * Memory links: a chat turn shared as `https://share.heyditto.ai/s/<shareId>`.
 *
 * Pasted into a composer, a memory link (or an in-app `ditto://memory/<pairId>`
 * link, which is first turned into one) becomes the token `@memory:<shareId>`.
 * The token is the whole reference: it is what the textarea holds, what the
 * durable draft saves, what the stored prompt keeps, and what the backend
 * resolves into a quoted reference for the model. Nothing else has to be
 * persisted for the chip to survive a reload, and history renders the chip
 * rather than the quoted text.
 */

// Mirrors the backend's pkg/shareid: 10 characters, no 0/O/1/l/I.
const SHARE_ID = "[23456789A-HJ-NP-Za-km-z]{10}"
const shareIdPattern = new RegExp(`^${SHARE_ID}$`)

const MEMORY_MENTION_PREFIX = "@memory:"

/** A `@memory:<shareId>` token; group 1 is the share id. */
export const memoryMentionTokenSource = `@memory:(${SHARE_ID})(?![\\w-])`

/**
 * `@memory:<shareId>` as a word of its own (at the start or after whitespace,
 * so `email@memory:…` is plain text); group 1 is the share id. What is sent,
 * the composer chips and history all use this boundary, so they agree.
 *
 * The boundary is a consumed `(?:^|\s)`, not a lookbehind: WebViews before
 * iOS 16.4 (the app supports iOS 15) reject lookbehind and would fail to load
 * the module. A match can therefore begin with that whitespace character.
 */
export const memoryMentionPattern = new RegExp(
  `(?:^|\\s)${memoryMentionTokenSource}`,
  "g"
)

export const isShareId = (value: string): boolean => shareIdPattern.test(value)

export const memoryMentionToken = (shareId: string): string =>
  `${MEMORY_MENTION_PREFIX}${shareId}`

// Production, the QA lane and its retired siblings, and every ephemeral
// preview (pr/be/br) serve shares from `<something>share.heyditto.ai`.
const shareHostPattern =
  /^(?:share|staging-share(?:-\d+)?|(?:pr|be|br)-[1-9]\d*-share)\.heyditto\.ai$/

/** The share id of a memory link, or null when `href` is not one. */
export function parseMemoryShareLink(href: string): string | null {
  let url: URL
  try {
    url = new URL(href.trim())
  } catch {
    return null
  }
  if (url.protocol !== "https:" || !shareHostPattern.test(url.hostname))
    return null
  const match = url.pathname.match(new RegExp(`^/s/(${SHARE_ID})/?$`))
  return match?.[1] ?? null
}

export type PastedMemoryLink =
  | { kind: "share"; shareId: string; start: number; end: number }
  | { kind: "pair"; pairId: string; start: number; end: number }

const linkCandidatePattern = /(?:https:\/\/|ditto:\/\/)[^\s<>()"'`]+/g

/**
 * Memory links inside pasted text, in order. Trailing sentence punctuation is
 * not part of a link, so "see https://share.heyditto.ai/s/<id>." still matches.
 */
export function findMemoryLinks(text: string): PastedMemoryLink[] {
  const links: PastedMemoryLink[] = []
  for (const match of text.matchAll(linkCandidatePattern)) {
    const raw = match[0].replace(/[.,;:!?]+$/, "")
    const start = match.index ?? 0
    const end = start + raw.length
    const shareId = parseMemoryShareLink(raw)
    if (shareId) {
      links.push({ kind: "share", shareId, start, end })
      continue
    }
    const ditto = parseDittoLink(raw)
    if (ditto?.kind === "memory")
      links.push({ kind: "pair", pairId: ditto.id, start, end })
  }
  return links
}

/** Unique share ids referenced by `@memory:` tokens, in order of appearance. */
export function memoryMentionShareIds(text: string): string[] {
  const ids: string[] = []
  for (const match of text.matchAll(memoryMentionPattern)) {
    const id = match[1] ?? ""
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * The composer mentions a memory token contributes. They are derived from the
 * text, not stored beside it, so a draft restored after a reload shows its
 * chips and a deleted token takes its reference with it.
 */
export function memoryComposerMentions(text: string): ComposerContextMention[] {
  return memoryMentionShareIds(text).map((shareId) => {
    const token = memoryMentionToken(shareId)
    return {
      mention: { type: "memory", id: shareId, token },
      displayToken: token,
    }
  })
}

/** Whether a turn in this graph can be linked (personal main graph only). */
export const canLinkMemoryInGraph = (
  kgID: string | undefined,
  uid: string | undefined
): boolean =>
  !kgID || kgID === "main" || (!!uid && kgID === `user_memories_${uid}`)

const isBoundary = (char: string | undefined) =>
  char === undefined || /\s/.test(char)

const isSentencePunctuation = (char: string | undefined) =>
  char !== undefined && /[.,;:!?]/.test(char)

/**
 * The composer after pasting `pasted` over `value[start, end)`, with every
 * resolved memory link replaced by its token. `shareIds[i]` is the share id
 * for `links[i]`, or null to keep that link's text as pasted (a
 * `ditto://memory` link that could not be turned into a share, say).
 *
 * Tokens are kept whitespace-separated from their neighbours — history only
 * renders a chip for a token that starts a word — and a paste that ends in a
 * token gets a trailing space, as a picked @ mention does, so typing continues
 * after the chip rather than inside it. The caret lands after the paste.
 * `inserted[i]` is exactly what replaced `links[i]` (the token and any
 * separator spaces) and where it starts in `message`, or null when the link
 * was kept as text, so a link that turns out not to be a memory can be put
 * back as it was pasted (see `revertPastedMemoryLink`).
 */
/**
 * Text a paste inserted for one link, and its offset in the composer.
 * `restore` is what to put back in its place when it differs from the link
 * as pasted (a trailing punctuation mark the segment absorbed).
 */
export type PastedSegment = { text: string; at: number; restore?: string }

export function pasteMemoryLinks(input: {
  value: string
  start: number
  end: number
  pasted: string
  links: readonly PastedMemoryLink[]
  shareIds: readonly (string | null)[]
}): { message: string; caret: number; inserted: (PastedSegment | null)[] } {
  const { value, start, end, pasted, links, shareIds } = input
  const inserted: (PastedSegment | null)[] = []
  let rewritten = ""
  let cursor = 0
  links.forEach((link, index) => {
    const shareId = shareIds[index]
    rewritten += pasted.slice(cursor, link.start)
    cursor = link.end
    if (!shareId) {
      rewritten += pasted.slice(link.start, link.end)
      inserted.push(null)
      return
    }
    const before = rewritten.length > 0 ? rewritten.at(-1) : value[start - 1]
    let segment = isBoundary(before) ? "" : " "
    segment += memoryMentionToken(shareId)
    const isLast = index === links.length - 1
    const next = pasted[link.end] ?? value[end]
    // Sentence punctuation stays attached ("see @memory:<id>."): the token
    // pattern ends at a non-word character, so it still parses.
    if (!isBoundary(next) && !isSentencePunctuation(next)) segment += " "
    else if (isLast && link.end === pasted.length && value[end] === undefined)
      segment += " "
    inserted.push({ text: segment, at: start + rewritten.length })
    rewritten += segment
  })
  const tail = pasted.slice(cursor)
  rewritten += tail
  // A paste that ends in a token plus sentence punctuation still ends at the
  // chip: add the trailing space after the punctuation, so typing continues
  // as a new word.
  const last = links.length - 1
  const lastSegment = inserted[last]
  if (
    lastSegment &&
    tail.length > 0 &&
    [...tail].every(isSentencePunctuation) &&
    value[end] === undefined
  ) {
    rewritten += " "
    // The space belongs to the paste: record it, with the punctuation, as
    // part of the segment so reverting the link takes it back out.
    inserted[last] = {
      text: lastSegment.text + tail + " ",
      at: lastSegment.at,
      restore: pasted.slice(links[last].start),
    }
  }
  return {
    message: value.slice(0, start) + rewritten + value.slice(end),
    caret: start + rewritten.length,
    inserted,
  }
}

/**
 * `text` with the reference a paste inserted put back as `original`, the link
 * as it was pasted. The composer may have been edited while the share was
 * looked up, and may hold the same reference elsewhere, so this replaces the
 * occurrence at or nearest the recorded offset rather than the first one —
 * and falls back to the bare token if the separators around it were edited.
 * Slicing, not `String.replace`, so `$&` in a URL is kept literally.
 */
export function revertPastedMemoryLink(
  text: string,
  inserted: PastedSegment,
  token: string,
  original: string
): string {
  for (const needle of [inserted.text, token]) {
    const at = nearestOccurrence(text, needle, inserted.at)
    if (at === -1) continue
    const replacement =
      needle === inserted.text ? (inserted.restore ?? original) : original
    return text.slice(0, at) + replacement + text.slice(at + needle.length)
  }
  return text
}

function nearestOccurrence(text: string, needle: string, near: number) {
  let best = -1
  for (
    let at = text.indexOf(needle);
    at !== -1;
    at = text.indexOf(needle, at + 1)
  ) {
    if (best === -1 || Math.abs(at - near) < Math.abs(best - near)) best = at
  }
  return best
}
