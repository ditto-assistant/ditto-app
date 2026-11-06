/** Opt-in timings for in-page mock work, kept separate from application work. */
export type SimulatorMockTiming = {
  kind: string
  start: number
  duration: number
}
const records: SimulatorMockTiming[] = []
const enabled =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("simTiming")

export function measureSimulatorMock<T>(kind: string, run: () => T): T {
  if (!enabled) return run()
  const start = performance.now()
  try {
    return run()
  } finally {
    records.push({ kind, start, duration: performance.now() - start })
    if (records.length > 500) records.shift()
  }
}

export const simulatorMockTimings = () => records.slice()
export const clearSimulatorMockTimings = () => {
  records.length = 0
}
