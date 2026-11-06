import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { getSimulatorGoogleStatus } from "../mockGoogleState"
import {
  homeDayStart,
  homeLocalDate,
  shiftHomeDate,
} from "@/lib/homeDataRequests"
import { failure, reply, route } from "./router"

const fetchedAt = () => new Date().toISOString()
const calendarStatus = () => {
  const google = getSimulatorGoogleStatus()
  return !google.isConnected
    ? "not_connected"
    : !google.calendarEnabled
      ? "disabled"
      : "ready"
}
const envelope = () => ({
  scope: "personal_account",
  status: calendarStatus(),
  fetchedAt: fetchedAt(),
})
/** Synthetic data only; routes exist solely in simulator builds. */
export const homeDataRoutes = [
  route("GET", "/api/v5/home/calendar/accounts", () =>
    reply({
      ...envelope(),
      accounts: getSimulatorGoogleStatus().accounts.map((account) => ({
        id: account.id,
        email: account.email,
        nickname: account.nickname,
        primary: account.isPrimary,
        selected: account.isPrimary,
      })),
    })
  ),
  route("GET", "/api/v5/home/calendar/calendars", ({ query }) =>
    reply({
      ...envelope(),
      accountId: query.get("accountId"),
      calendars: [
        {
          id: "sample@example.test",
          title: "Sample calendar",
          timezone: "America/Toronto",
          primary: true,
          accessRole: "owner",
        },
      ],
      truncated: false,
    })
  ),
  route("GET", "/api/v5/home/calendar/events", ({ query }) => {
    const from = query.get("from") ?? fetchedAt()
    const to = query.get("to") ?? fetchedAt()
    const zone = "America/Toronto"
    const day = homeLocalDate(new Date(from), zone)
    const titles = [
      "Design studio · sample",
      "Garden walk · sample",
      "Team planning · sample",
      "Museum afternoon · sample",
    ]
    const events = titles
      .map((title, index) => {
        const start = new Date(
          Date.parse(homeDayStart(shiftHomeDate(day, index + 1), zone)) +
            (10 + index) * 3_600_000
        )
        return {
          id: `sample-${index}`,
          title,
          status: "confirmed",
          start: { dateTime: start.toISOString(), timeZone: zone },
          end: {
            dateTime: new Date(start.getTime() + 3_600_000).toISOString(),
            timeZone: zone,
          },
        }
      })
      .filter(
        (event) =>
          Date.parse(event.start.dateTime) < Date.parse(to) &&
          (!query.get("q") ||
            event.title.toLowerCase().includes(query.get("q")!.toLowerCase()))
      )
    return reply({
      ...envelope(),
      accountId: query.get("accountId"),
      calendarId: query.get("calendarId"),
      timezone: zone,
      from,
      to,
      events,
      truncated: false,
    })
  }),
  route("GET", "/api/v5/home/memory-stats", ({ query }) => {
    const from = query.get("from")!
    const to = query.get("to")!
    const timezone = query.get("tz") ?? "UTC"
    const bucket = query.get("bucket") ?? "day"
    if (!from || !to || Date.parse(to) <= Date.parse(from))
      return failure(400, "Choose a valid sample window")
    const first = homeLocalDate(new Date(from), timezone)
    const last = homeLocalDate(new Date(to), timezone)
    const groups = new Map<string, number>()
    let i = 0
    for (
      let day = first;
      day < last && i < 367;
      day = shiftHomeDate(day, 1), i++
    ) {
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
      const key =
        bucket === "month"
          ? day.slice(0, 7)
          : bucket === "week"
            ? shiftHomeDate(day, -((weekday + 6) % 7))
            : day
      const count = weekday === 0 || weekday === 6 ? 0 : 8 + ((i * 7) % 21)
      groups.set(key, (groups.get(key) ?? 0) + count)
    }
    const buckets = [...groups].map(([key, count]) => ({ key, count }))
    return reply({
      kgID: query.get("graph") || `user_memories_${SIMULATOR_USER_ID}`,
      timezone,
      from,
      to,
      fetchedAt: fetchedAt(),
      bucket,
      total: buckets.reduce((sum, entry) => sum + entry.count, 0),
      buckets,
      measure: "recorded_memory_pairs",
      complete: true,
    })
  }),
]
