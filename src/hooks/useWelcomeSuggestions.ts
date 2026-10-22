import { WelcomeSuggestionsResponseSchema } from "@/api/welcomeSuggestions"
import { getUserTimezoneOffset } from "@/lib/time"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { createSignal, onCleanup } from "solid-js"

const FIFTEEN_MINUTES = 15 * 60 * 1000
const ONE_DAY = 24 * 60 * 60 * 1000
const WELCOME_SUGGESTION_CONTRACT = "useful-v4"

export type WelcomePeriod = "morning" | "afternoon" | "evening" | "night"

interface WelcomeClock {
  period: WelcomePeriod
  timezoneOffset: number
}

export function welcomePeriodForDate(date: Date): WelcomePeriod {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return "morning"
  if (hour >= 12 && hour < 17) return "afternoon"
  if (hour >= 17 && hour < 22) return "evening"
  return "night"
}

export function millisecondsUntilNextWelcomePeriod(date: Date): number {
  const next = new Date(date)
  const nextHour = [5, 12, 17, 22].find((hour) => hour > date.getHours())
  if (nextHour === undefined) {
    next.setDate(next.getDate() + 1)
    next.setHours(5, 0, 0, 0)
  } else {
    next.setHours(nextHour, 0, 0, 0)
  }
  return Math.max(1, next.getTime() - date.getTime())
}

function currentWelcomeClock(): WelcomeClock {
  return {
    period: welcomePeriodForDate(new Date()),
    timezoneOffset: getUserTimezoneOffset(),
  }
}

export function useWelcomeSuggestions() {
  const [clock, setClock] = createSignal(currentWelcomeClock())
  let boundaryTimer: ReturnType<typeof setTimeout> | undefined

  const refreshClock = () => setClock(currentWelcomeClock())
  const scheduleBoundaryRefresh = () => {
    boundaryTimer = setTimeout(() => {
      refreshClock()
      scheduleBoundaryRefresh()
    }, millisecondsUntilNextWelcomePeriod(new Date()))
  }

  const refreshVisibleClock = () => {
    if (document.visibilityState === "visible") refreshClock()
  }
  scheduleBoundaryRefresh()
  document.addEventListener("visibilitychange", refreshVisibleClock)
  onCleanup(() => {
    if (boundaryTimer !== undefined) clearTimeout(boundaryTimer)
    document.removeEventListener("visibilitychange", refreshVisibleClock)
  })

  return useDittoQuery({
    queryKey: () => [
      "welcome-suggestions",
      WELCOME_SUGGESTION_CONTRACT,
      clock().timezoneOffset,
      clock().period,
    ],
    url: (userId) =>
      `/api/v4/users/${encodeURIComponent(userId)}/welcome-suggestions?timezoneOffset=${clock().timezoneOffset}`,
    schema: WelcomeSuggestionsResponseSchema,
    staleTime: FIFTEEN_MINUTES,
    gcTime: ONE_DAY,
    refetchOnWindowFocus: true,
    retry: 1,
  })
}
