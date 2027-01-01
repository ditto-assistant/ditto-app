/** Playing something by name, and the playlists of the music apps. Pure. */
import type { LauncherApp, LauncherUsage, NowPlaying } from "./model"
import { appKey, habit, matchScore, NAMED_SCORE, normalizeQuery } from "./rank"
import type { Group, Row } from "./view"

export interface Playlist {
  name: string
  /** What the app says under it, such as who made it. */
  detail: string
  /** Which one it is among those with the same name. */
  nth: number
}

/** The playlists an app listed last. */
export interface PlaylistList {
  appId: string
  playlists: Playlist[]
  /** The app may have more that it didn't load yet. */
  partial?: true
}

export type PlaylistStep = { step: "playlists"; appId: string }

export interface PlayInput {
  text: string
  apps: readonly LauncherApp[]
  playlists: readonly PlaylistList[]
  music: NowPlaying | null
  usage: LauncherUsage
  now: number
}

/** The apps Ditto can search and play in, by their name on disk. */
const MUSIC_APPS = new Set(["YouTube Music", "TIDAL"])

export const isMusicApp = (app: LauncherApp) => MUSIC_APPS.has(app.name)

export const MAX_SONG = 100
/** Longer than this, "play" starts a request rather than a title. */
const MAX_WORDS = 10
const PLAY = /^(?:play|put on|listen to)\s+(\S.*)$/i
/** "play music" names nothing to look for. */
const NOTHING =
  /^(?:(?:a|any|me|my|some|the|this|that|it|music|songs?|tracks?)\s*)+$/i

export const playlistKey = (appId: string, { name, nth }: Playlist) =>
  `playlist:${appId}:${nth}:${name}`

export const playlistsTab = (app: LauncherApp): Row["tab"] =>
  isMusicApp(app)
    ? { label: "Playlists", action: { type: "pick-playlist", appId: app.id } }
    : undefined

/** What "play ..." asks for, and the app when it was named. */
export function playQuery(
  text: string,
  apps: readonly LauncherApp[]
): { wanted: string; app: LauncherApp | null } | null {
  const typed = text.trim()
  if (typed.includes("\n") || typed.length > MAX_SONG) return null
  let wanted = PLAY.exec(typed)?.[1].trim()
  if (!wanted || NOTHING.test(wanted)) return null
  if (wanted.split(/\s+/).length > MAX_WORDS) return null
  const lower = wanted.toLowerCase()
  const app =
    apps.find(({ name }) =>
      [" on ", " in "].some((word) =>
        lower.endsWith(`${word}${name.toLowerCase()}`)
      )
    ) ?? null
  if (app) wanted = wanted.slice(0, -(app.name.length + 4)).trim()
  return wanted ? { wanted, app } : null
}

/** What plays now comes first, then the app that is used most. */
function musicApps(input: PlayInput): LauncherApp[] {
  const found = input.apps.filter(isMusicApp)
  const current = input.music?.appId
  const score = new Map(
    found.map((app) => [
      app.id,
      app.id === current
        ? Infinity
        : habit(input.usage, appKey(app.id), "", input.now, app.used),
    ])
  )
  return found.sort((a, b) => score.get(b.id)! - score.get(a.id)!)
}

function playlistRow(app: LauncherApp, playlist: Playlist): Row {
  return {
    key: playlistKey(app.id, playlist),
    title: playlist.name,
    detail: playlist.detail,
    icon: { type: "app", id: app.id },
    kind: "Playlist",
    action: {
      type: "play-playlist",
      appId: app.id,
      name: playlist.name,
      nth: playlist.nth,
    },
    tab: playlistsTab(app),
  }
}

const allPlaylists = (input: PlayInput, app: LauncherApp | null) =>
  input.apps
    .filter((one) => isMusicApp(one) && (!app || one.id === app.id))
    .flatMap((one) =>
      (
        input.playlists.find(({ appId }) => appId === one.id)?.playlists ?? []
      ).map((playlist) => ({ app: one, playlist }))
    )

const HITS = 3

/** Playlists that `query` (normalized) names, in a plain search. */
export function playlistHits(
  query: string,
  input: PlayInput,
  app: LauncherApp | null = null
) {
  if (query.length < 2) return []
  return allPlaylists(input, app)
    .map(({ app: one, playlist }) => {
      const match = matchScore(query, playlist.name)
      const key = playlistKey(one.id, playlist)
      return {
        row: playlistRow(one, playlist),
        match,
        // An app or agent of the same name is what was meant.
        score: match - 60 + habit(input.usage, key, query, input.now),
      }
    })
    .filter(({ match }) => match >= NAMED_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, HITS)
}

/** The start of a playlist's name is enough to mean that one. */
const MEANT = 900

/** For "play ...": a playlist by that name, or a search in each music app. */
export function playGroup(input: PlayInput): Group | null {
  const apps = musicApps(input)
  const asked = apps.length ? playQuery(input.text, apps) : null
  if (!asked) return null
  const { wanted, app } = asked
  const named = playlistHits(
    normalizeQuery(wanted.replace(/^my\s+|\s+playlist$/gi, "")),
    input,
    app
  )
  const search = (app ? [app] : apps).map(
    (one): Row => ({
      key: `play:${one.id}`,
      title: `Play “${wanted}”`,
      detail: "",
      icon: { type: "app", id: one.id },
      kind: one.name,
      action: { type: "play-song", appId: one.id, song: wanted },
    })
  )
  const meant = named.filter(({ match }) => match >= MEANT)
  const others = named.filter(({ match }) => match < MEANT)
  return {
    label: "Play",
    rows: [
      ...meant.map(({ row }) => row),
      ...search,
      ...others.map(({ row }) => row),
    ],
  }
}

/** The playlists of one app, to choose from. */
export function playlistGroups(
  { appId }: PlaylistStep,
  input: PlayInput
): Group[] {
  const app = input.apps.find(({ id }) => id === appId)
  const query = normalizeQuery(input.text)
  const all = app ? allPlaylists(input, app) : []
  const found = query
    ? all
        .map((row) => ({ ...row, match: matchScore(query, row.playlist.name) }))
        .filter(({ match }) => match > 0)
        .sort((a, b) => b.match - a.match)
    : all
  return app && found.length
    ? [
        {
          label: `${app.name} playlists`,
          rows: found.map(({ playlist }) => ({
            ...playlistRow(app, playlist),
            tab: undefined,
          })),
        },
      ]
    : []
}

/** A saved list, checked. */
export function parsePlaylists(saved: unknown): PlaylistList | null {
  const row = (saved ?? {}) as Partial<Record<keyof PlaylistList, unknown>>
  if (typeof row.appId !== "string" || !Array.isArray(row.playlists))
    return null
  const playlists = row.playlists.flatMap((raw: unknown): Playlist[] => {
    const { name, detail, nth } = (raw ?? {}) as Partial<
      Record<keyof Playlist, unknown>
    >
    return typeof name === "string" &&
      name &&
      Number.isInteger(nth) &&
      Number(nth) >= 0
      ? [
          {
            name,
            detail: typeof detail === "string" ? detail : "",
            nth: nth as number,
          },
        ]
      : []
  })
  return {
    appId: row.appId,
    playlists,
    ...(row.partial === true ? { partial: true } : {}),
  }
}
