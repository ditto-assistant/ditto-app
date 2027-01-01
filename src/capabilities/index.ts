import manifestJson from "./manifest.generated.json"
import {
  type Capability,
  type CapabilityCategory,
  type CapabilityManifest,
} from "./schema"

/**
 * Runtime access to the capability manifest. The JSON is generated and
 * validated at build time by `scripts/build-capability-manifest.ts`, so we
 * trust its shape here and avoid re-running Zod on every load.
 *
 * This module is the single entry point every frontend discovery surface reads
 * from (Quick Search, the "What can Ditto do?" panel, the ui.navigate handler).
 */
const manifest = manifestJson as unknown as CapabilityManifest

export type { Capability, CapabilityCategory } from "./schema"

export function allCapabilities(): Capability[] {
  return manifest.capabilities
}

export function getCapability(id: string): Capability | undefined {
  return manifest.capabilities.find((c) => c.id === id)
}

/** Human-facing order for grouping in discovery UI. */
export const CATEGORY_ORDER: CapabilityCategory[] = [
  "chat",
  "memory",
  "code",
  "integrations",
  "files",
  "voice",
  "models",
  "account",
  "discovery",
  "about",
]

export const CATEGORY_LABELS: Record<CapabilityCategory, string> = {
  chat: "Chat",
  memory: "Memory & Knowledge",
  code: "Code & Agents",
  integrations: "Integrations",
  files: "Files",
  voice: "Voice",
  models: "Models",
  account: "Account & Settings",
  discovery: "Getting around",
  about: "How Ditto works",
}

export function capabilitiesByCategory(): {
  category: CapabilityCategory
  label: string
  capabilities: Capability[]
}[] {
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    capabilities: manifest.capabilities
      .filter((c) => c.category === category)
      .sort((a, b) => a.title.localeCompare(b.title)),
  })).filter((group) => group.capabilities.length > 0)
}

/**
 * Filler/question words stripped before matching so natural-language phrasings
 * ("how do I export my memories", "walk me through MCP connection") reduce to
 * their meaningful tokens.
 *
 * PARITY: this list and the scoring in {@link searchCapabilities} are a
 * hand-port of the backend `stopwords` + `Manifest.Search` in
 * pkg/capabilities/capabilities.go. The two have no shared source, so they must
 * be edited together — this STOPWORDS set is the most drift-prone part. Both
 * sides have tests pinning the key NL queries.
 */
const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "for",
  "in",
  "on",
  "and",
  "or",
  "is",
  "are",
  "do",
  "does",
  "did",
  "how",
  "what",
  "where",
  "when",
  "can",
  "could",
  "would",
  "will",
  "should",
  "i",
  "me",
  "my",
  "you",
  "your",
  "please",
  "walk",
  "through",
  "show",
  "tell",
  "help",
  "with",
  "want",
  "need",
  "about",
  "this",
  "that",
  "it",
  "go",
  "ditto",
  "am",
  "be",
  "us",
])

function meaningfulTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^[.,!?;:'"]+|[.,!?;:'"]+$/g, ""))
    .filter((t) => t.length > 0 && !STOPWORDS.has(t))
}

/**
 * Lowercased text to look for words in. A name written as one word with
 * capitals inside is added a second time with its parts separated, so "gpt"
 * finds "ChatGPT" and "hub" finds "GitHub".
 */
function searchableText(text: string): string {
  const parts = text.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ")
  return (parts === text ? text : `${text} ${parts}`).toLowerCase()
}

/**
 * True when a word in `text` is `token` or begins with it. Letters in the
 * middle of a word never count: "art" is not in "start", nor "line" in
 * "pipeline" (DITTO-5227).
 */
function hasWordStart(text: string, token: string): boolean {
  let at = text.indexOf(token)
  while (at >= 0) {
    if (at === 0 || !/[\p{L}\p{N}]$/u.test(text.slice(0, at))) return true
    at = text.indexOf(token, at + 1)
  }
  return false
}

/**
 * Lightweight ranked search over the manifest. Additive scoring across
 * title / keywords / example queries / summary; a capability matches on ANY
 * token (OR semantics, NOT every token) so filler-heavy queries still surface
 * the right feature. A token counts where a word begins with it, never in the
 * middle of a word. Mirrors the backend `Manifest.Search` used for chat.
 */
export function searchCapabilities(rawTerm: string, limit = 8): Capability[] {
  const tokens = meaningfulTokens(rawTerm)
  if (tokens.length === 0) return []

  const scored: { cap: Capability; score: number }[] = []
  for (const cap of manifest.capabilities) {
    const title = cap.title.toLowerCase()
    const titleText = searchableText(cap.title)
    const summary = searchableText(cap.summary)
    const keywords = cap.keywords.map((k) => k.toLowerCase())
    const keywordTexts = cap.keywords.map(searchableText)
    const examples = cap.exampleQueries.map(searchableText)

    let score = 0
    for (const token of tokens) {
      let tokenScore = 0
      if (title === token) tokenScore = 100
      else if (title.startsWith(token)) tokenScore = 60
      else if (hasWordStart(titleText, token)) tokenScore = 40
      if (keywords.some((k) => k === token))
        tokenScore = Math.max(tokenScore, 50)
      else if (keywordTexts.some((k) => hasWordStart(k, token)))
        tokenScore = Math.max(tokenScore, 25)
      if (examples.some((q) => hasWordStart(q, token)))
        tokenScore = Math.max(tokenScore, 20)
      if (hasWordStart(summary, token)) tokenScore = Math.max(tokenScore, 10)
      score += tokenScore
    }

    if (score > 0) scored.push({ cap, score })
  }

  scored.sort(
    (a, b) => b.score - a.score || a.cap.title.localeCompare(b.cap.title)
  )
  return scored.slice(0, limit).map((s) => s.cap)
}

export {
  type CapabilityDeepLinkTarget,
  parseCapabilityDeepLink,
} from "./deepLink"
