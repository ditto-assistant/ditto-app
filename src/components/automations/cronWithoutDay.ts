/**
 * A weekly schedule whose last day was turned off. CronBuilder writes it as a
 * cron expression with the weekday left out ("0 10 * *"). That isn't valid
 * cron, so it can't be saved, but it keeps the time and the empty day list
 * when the builder mounts again. A time left blank is "- -" (see CronBuilder).
 */
export function isCronWithoutDay(cron: string): boolean {
  return /^(\d+ \d+|- -) \* \*$/.test((cron || "").trim())
}
