import { createSignal } from "solid-js"
type Job = {
  key: string
  stop: () => void
  result?: string[]
  failed?: boolean
}
// Cancellation and duplicate checks must see writes even before Solid flushes.
let jobs: Job[] = []
let getOwner: (() => string | undefined) | undefined
const [version, changed] = createSignal(0)
export function owner() {
  version()
  return getOwner
}
export function desktopJob(id: string) {
  version()
  return jobs.find((j) => j.key === id)
}
export function setJobs(update: Job[] | ((xs: Job[]) => Job[])) {
  const active = jobs.some((j) => !j.failed)
  jobs = typeof update === "function" ? update(jobs) : update
  const next = jobs.some((j) => !j.failed)
  if (active !== next)
    void window.dittoDesktop?.setBackgroundReads?.(next).catch(() => {})
  changed((v) => v + 1)
}
export function desktopOwner(get: () => string | undefined) {
  const clear = () => jobs.forEach((j) => j.stop())
  clear()
  getOwner = get
  changed((v) => v + 1)
  window.addEventListener("pagehide", clear)
  return () => {
    window.removeEventListener("pagehide", clear)
    if (getOwner === get) {
      getOwner = undefined
      clear()
      changed((v) => v + 1)
    }
  }
}
