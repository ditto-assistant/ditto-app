/** Interpret a datetime-local field in its displayed IANA zone, independent of travel. */
export function groupMeDateTimeToISO(value: string, timeZone: string): string {
  if (!value) return ""
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
      value
    )
  if (!match) throw new RangeError("Invalid local date")
  const parts = match.slice(1, 7).map((part) => Number(part ?? 0))
  const milliseconds = Number((match[7] ?? "").padEnd(3, "0"))
  const stamp = (fields: number[], ms = 0) => {
    const date = new Date(0)
    date.setUTCFullYear(fields[0], fields[1] - 1, fields[2])
    date.setUTCHours(fields[3], fields[4], fields[5], ms)
    return date.getTime()
  }
  const wall = stamp(parts, milliseconds)
  const parsed = new Date(wall)
  if (
    parts[0] < 1 ||
    parsed.getUTCFullYear() !== parts[0] ||
    parsed.getUTCMonth() + 1 !== parts[1] ||
    parsed.getUTCDate() !== parts[2] ||
    parsed.getUTCHours() !== parts[3] ||
    parsed.getUTCMinutes() !== parts[4] ||
    parsed.getUTCSeconds() !== parts[5]
  )
    throw new RangeError("Invalid local date")
  const formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
  const inZone = (instant: number) => {
    const fields = Object.fromEntries(
      formatter
        .formatToParts(new Date(instant))
        .map((part) => [part.type, part.value])
    )
    return ["year", "month", "day", "hour", "minute", "second"].map((key) =>
      Number(fields[key])
    )
  }
  const candidates = new Set<number>()
  // Sample both sides of offset transitions; do not silently normalize a DST gap.
  for (const hours of [-36, -12, 0, 12, 36]) {
    const sample = wall + hours * 60 * 60 * 1000
    const offset = stamp(inZone(sample), milliseconds) - sample
    const candidate = wall - offset
    if (inZone(candidate).every((part, index) => part === parts[index]))
      candidates.add(candidate)
  }
  if (!candidates.size)
    throw new RangeError("Local date does not exist in this time zone")
  // Match the normal earlier occurrence for an ambiguous fall-back wall time.
  return new Date(Math.min(...candidates)).toISOString()
}
