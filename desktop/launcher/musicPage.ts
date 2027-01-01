/**
 * Reading the window of YouTube Music, as Ditto's computer use driver reports
 * it. Pure. What the person's library holds stays on this Mac.
 */
import type { Playlist } from "./playlists"

interface Element {
  index: number
  parent: number
  role: string
  label: string
  value: string
  url: string
  token: string
}

export interface MusicPage {
  /** What was searched for, or null on any other page. */
  searched: string | null
  /** The box to search in. */
  search: string | null
  /** The button that plays the best result. */
  best: { token: string; label: string } | null
  /** Empty when the sidebar is folded, which doesn't list them. */
  playlists: (Playlist & { play: string })[]
  /** The switch that folds the sidebar away, which hides the playlists. */
  sidebar: { token: string; folded: boolean } | null
}

const MAX_PLAYLISTS = 200
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "")
/** Spacing and letter forms can change on the way through the address. */
export const sameSearch = (a: string, b: string) =>
  a.normalize("NFC").replace(/\s+/g, " ").trim() ===
  b.normalize("NFC").replace(/\s+/g, " ").trim()

function parse(elements: unknown): Element[] {
  return (Array.isArray(elements) ? elements : []).flatMap(
    (raw: Record<string, unknown> | null) => {
      const index = Number(raw?.element_index)
      return raw && Number.isInteger(index)
        ? [
            {
              index,
              parent: Number(raw.parent_index ?? -1),
              role: str(raw.role),
              label: str(raw.label),
              value: str(raw.value),
              url: str(raw.url),
              token: str(raw.element_token),
            },
          ]
        : []
    }
  )
}

function searchOf(url: string): string | null {
  if (!URL.canParse(url)) return null
  const { pathname, searchParams } = new URL(url)
  return pathname === "/search" ? searchParams.get("q") : null
}

/** A playlist is the only link in the sidebar with a button in it. */
function readPlaylists(all: Element[]): MusicPage["playlists"] {
  const seen = new Map<string, number>()
  return all
    .filter(({ role, url }) => role === "AXLink" && !url)
    .flatMap((link) => {
      const inside = all.filter(({ parent }) => parent === link.index)
      const play = inside.find(
        ({ role, token }) => role === "AXButton" && token
      )
      const [name, detail] = inside
        .filter(({ role }) => role === "AXStaticText")
        .map(({ value, label }) => (value || label).slice(0, 200))
      if (!play || !name) return []
      const nth = seen.get(name) ?? 0
      seen.set(name, nth + 1)
      return [{ name, detail: detail ?? "", nth, play: play.token }]
    })
    .slice(0, MAX_PLAYLISTS)
}

/**
 * The best result comes first, as a card with its own button: Play, or Shuffle
 * for an artist. Without a card, the first row that can play will do. Its
 * button is named after the link beside it, in any language.
 */
function bestResult(all: Element[]): MusicPage["best"] {
  const start = all.findIndex(({ role }) => role === "AXRadioButton")
  if (start < 0) return null
  // The bar at the bottom has a Play button for what was playing before.
  const end = all.findIndex(
    ({ role }, at) => at > start && role === "AXToolbar"
  )
  const results = all.slice(start + 1, end < 0 ? undefined : end)
  const buttons = results.filter(
    ({ role, token, label }) => role === "AXButton" && token && label
  )
  const links = results.filter(
    ({ role, url, label }) => role === "AXLink" && url && label
  )
  const best =
    buttons.find(({ label }) => label === "Play" || label === "Shuffle") ??
    buttons.find((button) =>
      links.some(
        (link) =>
          Math.abs(link.index - button.index) <= 1 &&
          button.label !== link.label &&
          button.label.includes(link.label)
      )
    )
  return best ? { token: best.token, label: best.label } : null
}

export function readMusicPage(elements: unknown): MusicPage {
  const all = parse(elements)
  const page = all.find(({ role }) => role === "AXWebArea")
  const searched = page ? searchOf(page.url) : null
  const box = all.findIndex(({ role }) => role === "AXComboBox")
  // The only switch before the search box.
  const sidebar = all
    .slice(0, Math.max(0, box))
    .find(({ role }) => role === "AXCheckBox")
  return {
    searched,
    search: all[box]?.token || null,
    best: searched === null ? null : bestResult(all),
    playlists: readPlaylists(all),
    sidebar: sidebar?.token
      ? { token: sidebar.token, folded: sidebar.value === "0" }
      : null,
  }
}
