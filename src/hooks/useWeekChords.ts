import { createMemo } from "solid-js"
import { WeekChordsResponseSchema, weekChordsURL } from "@/api/weekChords"
import { buildProgression } from "@/components/week/weekMusic"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const weekTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

export const FLAG_WEEK_CHORDS = "week_chords"

/** The week's data and its progression. Optional data: never suspends.
 * Nothing is fetched while the week_chords flag is off (a direct /week link
 * included). */
export function useWeekChords() {
  const graph = useActiveGraphState()
  const enabled = useFeature(FLAG_WEEK_CHORDS)
  const zone = weekTimeZone()
  const query = useDittoQuery({
    queryKey: () => [
      "week-chords",
      graph().ready ? graph().kgID : undefined,
      zone,
    ],
    url: () => weekChordsURL(graph().kgID ?? "", zone),
    schema: WeekChordsResponseSchema,
    enabled: () => enabled() && graph().ready,
    staleTime: 15 * 60_000,
    // A week whose tones fell back to counts (the tone call failed) is not
    // worth keeping: ask again on the next visit. The server holds that
    // fallback for two minutes, not fifteen.
    refetchOnMount: (q) =>
      (q.state.data as { toneSource?: string } | undefined)?.toneSource ===
      "counts"
        ? "always"
        : true,
    retry: 1,
  })
  const data = () => queryData(query)
  const progression = createMemo(() => {
    const week = data()
    if (!week) return undefined
    return buildProgression(week.days, { weekTone: week.weekTone })
  })
  return { query, data, progression, enabled }
}
