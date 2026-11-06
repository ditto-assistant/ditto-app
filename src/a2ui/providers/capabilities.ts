/**
 * Cards for the app's own settings and capabilities.
 *
 * The settings registry only covers 11 ENUMERABLE preferences — theme, font
 * size, enter key. Ask "show me github settings" and it had nothing, because
 * GitHub is an integration, not a one-of-N pick. The whole rest of the app's
 * surface area — Agents, Models, Memory, Usage, MCP, Workflows, integrations
 * — had no card at all, so gen UI looked like a tasks feature.
 *
 * `capabilities/prose.ts` already describes every one of them: one entry per
 * Settings tab (CI fails if a tab is missing) plus curated capabilities like
 * the GitHub integration. That is the catalogue this reads. Nothing here is
 * authored twice.
 *
 * A card that cannot CHANGE a thing still takes you to it: `openSettingsTab`
 * is a real registry action, so "show me github settings" ends with a button
 * that lands on Settings → Agents.
 */

import manifest from "@/capabilities/manifest.generated.json"
import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  NAVIGATION_SPACE_TABS,
  navigationPathForTab,
} from "@/lib/navigationSpaces"

// Pure navigation data keeps this provider usable from the prompt pipeline:
// importing settings components here would pull auth/platform UI into LLM.ts.
// Every configuration prefix opens a tab where it lives now (DITTO-2122), so
// a deep link written before a page moved (an older manifest, the backend's
// copy of it) still resolves to that page.
const tabsByCapabilityPath = new Map<string, SettingsSurfaceTab>(
  Object.values(NAVIGATION_SPACE_TABS).flatMap((tabs) =>
    tabs.flatMap((tab) => [
      [navigationPathForTab(tab), tab] as const,
      [`/settings/${tab}`, tab] as const,
      [`/ai/${tab}`, tab] as const,
      [`/connections/${tab}`, tab] as const,
    ])
  )
)
// Teleport became a section of Ditto Code (DITTO-2124).
for (const prefix of ["/connections", "/ai", "/settings"])
  tabsByCapabilityPath.set(`${prefix}/teleport`, "ditto-code")

export function tabForCapabilityLink(
  path: string | undefined
): SettingsSurfaceTab | undefined {
  return path ? tabsByCapabilityPath.get(path) : undefined
}

interface ManifestEntry {
  id: string
  title: string
  summary: string
  deepLink?: string
  howTo?: string[]
  keywords?: string[]
  exampleQueries?: string[]
}

/** A thing the user can be shown, flattened from the capability manifest. */
interface Topic {
  /** Manifest id, so a topic can claim an in-card action. */
  id: string
  /** Settings tab id, when this opens one. */
  tab?: string
  title: string
  summary: string
  howTo: string[]
  /** Everything that should match this topic, lowercased. */
  terms: string[]
}

/**
 * Settings tabs and capabilities, as one searchable list.
 *
 * Read from the GENERATED manifest, not from `prose.ts` + `settingsNav.tsx`.
 * The nav is a TSX component module, and importing it here dragged the whole
 * UI dependency tree — platform detection included — into `LLM.ts`, which
 * broke 70 unrelated tests. The manifest is the same data as plain JSON.
 */
function topics(): Topic[] {
  return (manifest.capabilities as ManifestEntry[]).map((entry) => ({
    id: entry.id,
    tab: tabForCapabilityLink(entry.deepLink),
    title: entry.title,
    summary: entry.summary,
    howTo: entry.howTo ?? [],
    terms: [
      entry.title,
      ...(entry.keywords ?? []),
      ...(entry.exampleQueries ?? []),
    ]
      .filter(Boolean)
      .map((term) => term.toLowerCase()),
  }))
}

/** Words too generic to identify a topic on their own. */
const STOP = new Set([
  "settings",
  "setting",
  "show",
  "me",
  "the",
  "my",
  "open",
  "how",
  "do",
  "i",
  "a",
  "to",
  "in",
  "for",
  "and",
  "what",
  "is",
  "can",
  "you",
  "this",
  "that",
  "these",
  "those",
  "there",
  "here",
  "with",
  "about",
  "please",
])

/**
 * A partial substring match alone is not evidence. "What is this?" scored a 1
 * against some term, matched, and swallowed a prompt that should have gone to
 * the model — so a topic must be named, not merely brushed against.
 */
const MIN_SCORE = 3

/**
 * The message must be ASKING ABOUT the app, not merely mentioning a noun the
 * app also uses.
 *
 * Without this, "summarise this document" matched Files & documents and
 * "What is this?" plus a base64 image payload matched image generation — both
 * hijacked prompts that belonged to the model. A noun is a topic; a noun plus
 * one of these is a question about Ditto.
 */
const ASKING =
  /\b(settings?|show me|open|how do i|how do you|how does|where is|where do i|where can i|set up|setup|connect|enable|disable|turn on|turn off|configure)\b/i

/**
 * The topic a message is asking about, or null.
 *
 * Matches on a distinctive word rather than the whole phrase, so "show me
 * github settings" finds GitHub — but a bare "settings" matches nothing,
 * because every topic would tie and the answer would be arbitrary.
 */
export function matchTopic(prompt: string): Topic | null {
  if (!ASKING.test(prompt)) return null
  const words = prompt
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((word) => word.length > 2 && !STOP.has(word))
  if (words.length === 0) return null

  let best: { topic: Topic; score: number } | null = null
  for (const topic of topics()) {
    const title = topic.title.toLowerCase()
    let score = 0
    for (const word of words) {
      // What a thing IS BEATS what merely mentions it. Without this, "github"
      // tied between the GitHub integration and Ditto Code (which lists it as
      // a keyword), and list order decided — so "show me github settings"
      // answered with Ditto Code.
      // Tolerate the plural: users say "model settings", the tab is "Models".
      if (title === word || title === `${word}s` || `${title}s` === word) {
        score += 10
      } else if (title.includes(word)) score += 5
      else if (topic.terms.includes(word)) score += 3
      else if (topic.terms.some((term) => term.includes(word))) score += 1
    }
    if (score >= MIN_SCORE && (!best || score > best.score)) {
      best = { topic, score }
    }
  }
  return best?.topic ?? null
}

/**
 * Topics that can be DONE from the card.
 *
 * A card that lists steps and then sends you to Settings has just written
 * instructions — the point is that the thing happens here. Each entry names a
 * registry action; everything else still falls back to opening its tab,
 * because no in-card equivalent exists for it yet.
 */
const IN_CARD_ACTIONS: Record<string, { action: string; label: string }> = {
  "integration.github": { action: "connectGitHub", label: "Connect GitHub" },
}

/** Build the card for a topic. */
export function capabilityCard(topic: Topic): GenUICardValue {
  return {
    kind: "gen_ui",
    version: "1",
    uiId: `capability-${topic.tab ?? topic.title.toLowerCase()}`,
    placement: "inline",
    presentation: "review",
    state: "complete",
    eyebrow: "Settings",
    title: topic.title,
    summary: topic.summary,
    sections:
      topic.howTo.length > 0
        ? [
            {
              type: "checklist",
              title: "How",
              body: "",
              items: topic.howTo.slice(0, 8).map((step, i) => ({
                id: `s-${i}`,
                label: step,
                value: "",
                description: "",
                status: "ready" as const,
              })),
            },
          ]
        : [{ type: "text", title: "", body: topic.summary, items: [] }],
    actions: buildActions(topic),
  } as GenUICardValue
}

/** Do it here if we can; otherwise offer the way in. */
function buildActions(topic: Topic): GenUICardValue["actions"] {
  const inCard = IN_CARD_ACTIONS[topic.id]
  if (inCard) {
    return [
      {
        id: "do",
        label: inCard.label,
        kind: "invoke",
        action: inCard.action,
        args: {},
        style: "primary",
      },
    ] as GenUICardValue["actions"]
  }
  // Only offered when there is a tab to land on — a button that navigates
  // nowhere is worse than no button.
  return (
    topic.tab
      ? [
          {
            id: "open",
            label: `Open ${topic.title}`,
            kind: "invoke",
            action: "openSettingsTab",
            args: { tab: topic.tab },
            style: "primary",
          },
        ]
      : []
  ) as GenUICardValue["actions"]
}
