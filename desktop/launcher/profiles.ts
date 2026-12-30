/** Chrome profiles in the launcher: finding one, and opening links in it. Pure. */
import type { LauncherApp, LauncherProfile, LauncherUsage } from "./model"
import { habit, matchScore, normalizeQuery, usageScore } from "./rank"
import type { Group, Row } from "./view"

export const MAX_NICKNAME = 40

export type ProfileStep =
  /** Choosing one of a browser's profiles. */
  | { step: "pick"; appId: string }
  /** Typing a nickname for one. */
  | { step: "name"; id: string }

export interface ProfileInput {
  text: string
  profiles: readonly LauncherProfile[]
  usage: LauncherUsage
  now: number
}

export const profileKey = (id: string) => `profile:${id}`
/** Remembers which profile a site is opened in. */
export const linkKey = (url: string, id: string) =>
  `link:${new URL(url).hostname}:${id}`

/** Bare names with these endings are sites; "main.ts" and "notes.md" are not. */
const SITE =
  /^(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|app|co|gov|edu|me|so|gg|tv|xyz)(?::\d+)?$/i
const PAGE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?[/?#]\S*$/i
const LOCAL = /^localhost(?::\d+)?(?:[/?#]\S*)?$/i

/** The web address when that is all that was typed, or null. */
export function parseLink(text: string): string | null {
  const typed = text.trim()
  if (!typed || typed.length > 8192 || /\s/.test(typed)) return null
  const full = /^https?:\/\//i.test(typed)
    ? typed
    : LOCAL.test(typed)
      ? `http://${typed}`
      : SITE.test(typed) || PAGE.test(typed)
        ? `https://${typed}`
        : null
  return full && URL.canParse(full) ? new URL(full).href : null
}

/** One profile is just the browser, so there is nothing to choose. */
export function profilesOf(
  appId: string,
  profiles: readonly LauncherProfile[]
): LauncherProfile[] {
  const own = profiles.filter((profile) => profile.appId === appId)
  return own.length > 1 ? own : []
}

export const profilesTab = (appId: string): Row["tab"] => ({
  label: "Profiles",
  action: { type: "pick-profile", appId },
})

const title = (profile: LauncherProfile) => profile.nickname || profile.name

function profileRow(profile: LauncherProfile, url: string | null): Row {
  return {
    key: profileKey(profile.id),
    title: title(profile),
    detail: [profile.nickname && profile.name, profile.email]
      .filter(Boolean)
      .join(" · "),
    icon: { type: "app", id: profile.appId },
    kind: profile.browser,
    action: { type: "open-profile", id: profile.id, url },
  }
}

/** The ones used most from here first, then as Chrome last used them. */
function ordered(
  profiles: readonly LauncherProfile[],
  input: ProfileInput,
  url: string | null = null
): LauncherProfile[] {
  const score = new Map(
    profiles.map(({ id }) => [
      id,
      [
        url ? usageScore(input.usage, linkKey(url, id), input.now) : 0,
        usageScore(input.usage, profileKey(id), input.now),
      ],
    ])
  )
  return [...profiles].sort((a, b) => {
    const [siteA, usedA] = score.get(a.id)!
    const [siteB, usedB] = score.get(b.id)!
    return siteB - siteA || usedB - usedA || b.activeAt - a.activeAt
  })
}

/** How well `query` names this profile. A nickname beats an app's name. */
function profileMatch(query: string, profile: LauncherProfile): number {
  const named = matchScore(query, profile.nickname)
  return Math.max(
    named && named + 60,
    matchScore(query, profile.name) - 20,
    // Many profiles share the start of an address, so a letter or two is not one.
    query.length > 2 ? matchScore(query, profile.email) - 60 : 0,
    // "chrome work" says which Work is meant.
    query.includes(" ")
      ? matchScore(query, `${profile.browser} ${title(profile)}`) - 50
      : 0,
    0
  )
}

export interface ProfileHit {
  match: number
  score: number
  row: Row
}

/**
 * Profiles for a search. `top` is the best app found: when that is a browser,
 * its profiles follow it, so Down reaches them.
 */
export function profileHits(
  query: string,
  top: { item: LauncherApp; match: number; score: number } | undefined,
  input: ProfileInput
): ProfileHit[] {
  const under = new Set(
    top ? profilesOf(top.item.id, input.profiles).map(({ id }) => id) : []
  )
  const choices = input.profiles.filter(
    ({ appId, nickname }) =>
      nickname || profilesOf(appId, input.profiles).length > 0
  )
  return ordered(choices, input).flatMap((profile) => {
    const key = profileKey(profile.id)
    const own = profileMatch(query, profile)
    let match = own
    let score = own && own + habit(input.usage, key, query, input.now)
    if (top && under.has(profile.id)) {
      const learned = input.usage.learned[query]?.id === key
      match = Math.max(match, top.match)
      score = Math.max(score, top.score + (learned ? 1 : -1))
    }
    if (match === 0) return []
    const row = profileRow(profile, null)
    if (profilesOf(profile.appId, input.profiles).length)
      row.tab = profilesTab(profile.appId)
    return [{ match, score, row }]
  })
}

/** Where a link can be opened, the profile this site was opened in first. */
export const linkGroup = (url: string, input: ProfileInput): Group => ({
  label: "Open link in",
  rows: ordered(input.profiles, input, url).map((profile) =>
    profileRow(profile, url)
  ),
})

export function profileGroups(step: ProfileStep, input: ProfileInput): Group[] {
  if (step.step === "name") {
    const profile = input.profiles.find(({ id }) => id === step.id)
    if (!profile) return []
    const nickname = input.text.trim().slice(0, MAX_NICKNAME)
    if (!nickname && !profile.nickname) return []
    return [
      {
        label: [profile.name, profile.email].filter(Boolean).join(" · "),
        rows: [
          {
            key: "name-profile",
            title: nickname ? `Call it “${nickname}”` : "Remove the nickname",
            detail: "",
            icon: { type: "app", id: profile.appId },
            kind: "",
            action: { type: "name-profile", id: profile.id, nickname },
          },
        ],
      },
    ]
  }
  const query = normalizeQuery(input.text)
  const own = ordered(profilesOf(step.appId, input.profiles), input)
  const found = query
    ? own
        .map((profile) => ({ profile, match: profileMatch(query, profile) }))
        .filter(({ match }) => match > 0)
        .sort((a, b) => b.match - a.match)
        .map(({ profile }) => profile)
    : own
  return found.length
    ? [
        {
          label: `${found[0].browser} profiles`,
          rows: found.map((profile) => profileRow(profile, null)),
        },
      ]
    : []
}
