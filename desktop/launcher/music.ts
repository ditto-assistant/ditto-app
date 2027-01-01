/** What plays on this Mac, as rows in the launcher. Pure; nowPlaying.ts asks macOS. */
import type { MusicCommand, NowPlaying } from "./model"
import { playlistsTab } from "./playlists"
import type { Row } from "./view"

export const MUSIC_COMMANDS: readonly MusicCommand[] = [
  "previous",
  "toggle",
  "next",
  "shuffle",
  "repeat",
]

export const isMusicCommand = (value: unknown): value is MusicCommand =>
  MUSIC_COMMANDS.includes(value as MusicCommand)

/** What each is asked for by. */
const WORDS: Record<MusicCommand, string[]> = {
  toggle: ["play", "pause", "resume", "stop", "unpause"],
  next: ["next", "skip", "forward"],
  previous: ["previous", "prev", "back", "last"],
  shuffle: ["shuffle", "random"],
  repeat: ["loop", "repeat"],
}
/** "skip this song" says no more than "skip". */
const FILLER = /\b(the|this|that|a|my|song|songs|track|music|playback)\b/g

/** Left out when the app doesn't say that it takes them. */
export const offered = (music: NowPlaying): MusicCommand[] =>
  MUSIC_COMMANDS.filter((command) =>
    command === "toggle"
      ? true
      : command === "next" || command === "previous"
        ? music[command]
        : music[command] !== null
  )

export function commandTitle(command: MusicCommand, music: NowPlaying): string {
  switch (command) {
    case "toggle":
      return music.playing ? "Pause" : "Play"
    case "next":
      return "Next song"
    case "previous":
      return "Previous song"
    case "shuffle":
      return music.shuffle ? "Turn off shuffle" : "Shuffle"
    case "repeat":
      return music.repeat === "one" ? "Stop looping" : "Loop this song"
  }
}

/**
 * What a screen reader says of the row, whose buttons are only for a pointer.
 * In typed text the arrows move the cursor, so there a skip is typed.
 */
export function musicKeys(music: NowPlaying, hasText: boolean): string {
  const typed = [
    hasText && music.next && "next",
    hasText && music.previous && "previous",
    music.shuffle !== null && "shuffle",
    music.repeat !== null && "loop",
  ].filter(Boolean)
  return [
    `${music.playing ? "Playing" : "Paused"} in ${music.appName}.`,
    `Enter ${music.playing ? "pauses" : "plays"}.`,
    !hasText && music.next && "Right arrow plays the next song.",
    !hasText && music.previous && "Left arrow plays the previous song.",
    typed.length > 0 && `Or type ${typed.join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ")
}

const songOf = ({ title, artist }: NowPlaying) =>
  [title, artist].filter(Boolean).join(" · ")

/** What plays, with its buttons. */
export function nowPlayingRow(music: NowPlaying): Row {
  return {
    key: "music",
    title: music.title,
    detail: music.artist,
    icon: music.art
      ? { type: "cover", src: music.art }
      : music.appId
        ? { type: "app", id: music.appId }
        : { type: "glyph", name: "play" },
    kind: music.appName,
    action: { type: "music", command: "toggle" },
    tab: playlistsTab({ id: music.appId, name: music.appName }),
    music,
  }
}

/** The commands that `query` (normalized) asks for, on matchScore's scale. */
export function musicHits(
  query: string,
  music: NowPlaying | null
): { row: Row; match: number; score: number }[] {
  const asked = query.replace(FILLER, " ").replace(/\s+/g, " ").trim()
  if (!music || asked.length < 2) return []
  return offered(music).flatMap((command) => {
    const words = WORDS[command]
    const match = words.includes(asked)
      ? 1000
      : words.some((word) => word.startsWith(asked))
        ? 850
        : 0
    if (!match) return []
    const row: Row = {
      key: `music:${command}`,
      title: commandTitle(command, music),
      detail: songOf(music),
      icon: { type: "glyph", name: commandGlyph(command, music) },
      kind: music.appName,
      action: { type: "music", command },
    }
    return [{ row, match, score: match }]
  })
}

export const commandGlyph = (command: MusicCommand, music: NowPlaying) =>
  command === "toggle" ? (music.playing ? "pause" : "play") : command
