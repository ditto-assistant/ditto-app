/**
 * Reading the window of TIDAL, as Ditto's computer use driver reports it.
 * Pure. What the person's library holds stays on this Mac.
 */
import type { Element, ListedPlaylist, MusicPage } from "./musicPage"

const MAX_PLAYLISTS = 200
/** How far down the results an exact title may be behind its artist. */
const TOP_RESULTS = 8

const words = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

const pathOf = (url: string) => (URL.canParse(url) ? new URL(url).pathname : "")
const isPlaylist = (url: string) => /^\/playlist\/[^/]+$/.test(pathOf(url))

/** The sidebar lists them before the search box. */
function readPlaylists(all: Element[], box: number): ListedPlaylist[] {
  const seen = new Map<string, number>()
  return all
    .slice(0, Math.max(0, box))
    .filter(({ role, url }) => role === "AXLink" && isPlaylist(url))
    .flatMap((link) => {
      const inside = all.filter(({ parent }) => parent === link.index)
      const [name, detail] = inside
        .filter(({ role }) => role === "AXStaticText")
        .map(({ value, label }) => (value || label).slice(0, 200))
      if (!name || !link.token) return []
      const nth = seen.get(name) ?? 0
      seen.set(name, nth + 1)
      // Without one when the sidebar is folded, and while it is in the player.
      const play = inside.find(({ role }) => role === "AXButton")
      return [
        {
          name,
          detail: detail ?? "",
          nth,
          play: play?.token ?? "",
          page: { link: link.token, url: link.url },
        },
      ]
    })
    .slice(0, MAX_PLAYLISTS)
}

/**
 * The first result plays, except that an artist can come before the song that
 * was asked for by title and artist.
 */
function bestResult(
  all: Element[],
  box: number,
  searched: string
): MusicPage["best"] {
  const groups = new Map(
    all
      .slice(box + 1)
      .filter(({ role }) => role === "AXGroup")
      .map((group) => [group.index, group])
  )
  const starts = all.flatMap((button, at) =>
    button.role === "AXButton" && button.token && groups.has(button.parent)
      ? [{ button, at }]
      : []
  )
  const results = starts.flatMap(({ button, at }, nth) => {
    const name = groups.get(button.parent)!.label
    const row = all.slice(at + 1, starts[nth + 1]?.at)
    const link = row.find(
      ({ role, url, label }) => role === "AXLink" && url && label === name
    )
    return link
      ? [
          {
            token: button.token,
            label: name,
            url: link.url,
            artist: pathOf(link.url).startsWith("/artist/"),
            words: new Set(
              row
                .filter(({ role }) => role === "AXLink")
                .flatMap(({ label }) => words(label))
            ),
          },
        ]
      : []
  })
  let best = results[0]
  if (!best) return null
  if (best.artist) {
    const artist = best.words
    const title = words(searched).filter((word) => !artist.has(word))
    const named = results
      .slice(1, TOP_RESULTS)
      .find((row) => !row.artist && title.every((word) => row.words.has(word)))
    if (title.length && named) best = named
  }
  return { token: best.token, label: best.label, url: best.url }
}

/** Play at the top of a playlist's own page. */
function readHeader(all: Element[], box: number): string | null {
  const heading = all.findIndex(
    ({ role }, at) => at > box && role === "AXHeading"
  )
  if (heading < 0) return null
  const end = all.findIndex(
    ({ role, label }, at) =>
      at > heading && (role === "AXTable" || label === "Now Playing")
  )
  return (
    all
      .slice(heading, end < 0 ? heading : end)
      .find(({ role, label }) => role === "AXButton" && label === "Play")
      ?.token || null
  )
}

export function readTidalPage(
  all: Element[],
  url: string,
  searched: string | null
): MusicPage {
  // The first one: a playlist's page has another for its tracks.
  const box = all.findIndex(({ role }) => role === "AXTextField")
  const playlists = readPlaylists(all, box)
  return {
    searched,
    search: all[box]?.token || null,
    best: searched === null || box < 0 ? null : bestResult(all, box, searched),
    playlists,
    // A folded one still lists them.
    sidebar: null,
    open:
      box >= 0 && isPlaylist(url) ? { url, play: readHeader(all, box) } : null,
  }
}
