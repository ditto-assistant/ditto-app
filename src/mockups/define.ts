import {
  type Component,
  createContext,
  type JSX,
  onMount,
  useContext,
} from "solid-js"
import type { Timeline } from "./timeline"

export type MockupVersion = {
  /** URL slug: /mockups/<set>/<id>. */
  id: string
  /** Short button label. */
  label: string
  /** One sentence that applies to this version and no other. */
  idea: string
  component: Component
}

export type MockupSet = {
  title: string
  /** Jira key tracking this round, e.g. DITTO-1044. */
  issue?: string
  summary?: JSX.Element | string
  versions: MockupVersion[]
}

export const defineMockupSet = (set: MockupSet): MockupSet => set

type PlaybackRegistry = {
  register: (timeline: Timeline | undefined) => void
}

export const PlaybackContext = createContext<PlaybackRegistry>()

/**
 * Hand a version's timeline to the shell so its Play / Pause / Restart bar
 * drives it. Auto-plays once on mount unless `autoplay` is false.
 */
export function usePlayback(
  timeline: Timeline,
  options: { autoplay?: boolean } = {}
): Timeline {
  const registry = useContext(PlaybackContext)
  registry?.register(timeline)
  onMount(() => {
    if (options.autoplay !== false) timeline.play()
  })
  return timeline
}
