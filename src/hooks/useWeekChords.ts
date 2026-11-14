import { createMemo } from "solid-js"
import { WeekChordsResponseSchema, weekChordsURL } from "@/api/weekChords"
import { buildProgression } from "@/components/week/weekMusic"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const weekTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

/** The week's data and its progression. Optional data: never suspends. */
export function useWeekChords() {
  const graph = useActiveGraphState()
  const zone = weekTimeZone()
  const query = useDittoQuery({
    queryKey: () => [
      "week-chords",
      graph().ready ? graph().kgID : undefined,
      zone,
    ],
    url: () => weekChordsURL(graph().kgID ?? "", zone),
    schema: WeekChordsResponseSchema,
    enabled: () => graph().ready,
    staleTime: 15 * 60_000,
    retry: 1,
  })
  const data = () => queryData(query)
  const progression = createMemo(() => {
    const week = data()
    if (!week) return undefined
    return buildProgression(week.days, { weekTone: week.weekTone })
  })
  return { query, data, progression }
}
