import { readFileSync } from "node:fs"

export type ProbeReport = {
  passed: boolean
  redirects: Array<{
    path: string
    status: number
    location: string | null
    legacyShell: boolean
  }>
  unchanged: string[]
  error?: string
}

/** The parts of spawnSync's result that say how the emulator ended. */
export type EmulatorRun = {
  status: number | null
  signal: NodeJS.Signals | null
  /** Null when the command itself could not start. */
  stdout: string | null
  stderr: string | null
  error?: Error
}

const OUTPUT_TAIL = 2_000

export function emulatorOutput(run: EmulatorRun): string {
  return (run.stdout ?? "") + (run.stderr ?? "")
}

/**
 * Reads what the probe wrote. The probe writes its report once the emulator
 * has started, so a missing or broken one means the run failed earlier: say
 * how the emulator ended instead of only that a file is missing.
 */
export function readProbeReport(
  reportPath: string,
  run: EmulatorRun,
  logPath: string
): ProbeReport {
  let problem: string
  try {
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as ProbeReport
    if (
      typeof report?.passed === "boolean" &&
      Array.isArray(report.redirects) &&
      Array.isArray(report.unchanged)
    )
      return report
    problem = "The Hosting probe wrote an incomplete report."
  } catch (error) {
    problem =
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "The Hosting emulator stopped before the probe ran."
        : `The Hosting probe's report can't be read: ${(error as Error).message}`
  }
  const output = emulatorOutput(run).trim()
  throw new Error(
    [
      problem,
      `Exit status: ${run.status ?? "none"}${run.signal ? ` (${run.signal})` : ""}`,
      run.error && `Cause: ${run.error.message}`,
      `Full log: ${logPath}`,
      output && `Last output:\n${output.slice(-OUTPUT_TAIL)}`,
    ]
      .filter(Boolean)
      .join("\n")
  )
}
