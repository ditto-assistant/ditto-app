/**
 * `?scenario=wide-csv`: one CSV artifact far wider than any viewport.
 *
 * ditto-app#2104 reported a 12-column cue sheet with long text fields whose
 * right-hand columns could not be reached. The default simulator account has
 * no CSV at all, so nothing exercised the CSV preview's horizontal overflow.
 * The id is stable so a probe can open it straight from
 * `/files?artifact=sim-wide-csv&owner=main`.
 */
export const WIDE_CSV_ARTIFACT_ID = "sim-wide-csv"
export const WIDE_CSV_PATH = "shows/launch-night-cue-sheet.csv"
export const WIDE_CSV_COLUMNS = [
  "cue",
  "scene",
  "time_in",
  "time_out",
  "speaker",
  "line",
  "lighting",
  "audio",
  "video",
  "user_meaning",
  "wiring_hook",
  "notes",
] as const

const longText = (row: number, label: string) =>
  `${label} for cue ${row}: hold until the presenter finishes the sentence, then fade over two seconds while the stage manager confirms the next position on the headset channel`

export function wideCsvContent(rows = 24): string {
  const lines = [WIDE_CSV_COLUMNS.join(",")]
  for (let row = 1; row <= rows; row++) {
    lines.push(
      [
        `Q${row}`,
        `Act ${Math.ceil(row / 8)}`,
        `00:${String(row).padStart(2, "0")}:00`,
        `00:${String(row).padStart(2, "0")}:45`,
        row % 2 ? "Host" : "Guest",
        `"${longText(row, "Line")}"`,
        "Warm wash 60%",
        "Walk-in bed -6 dB",
        "Lower third",
        `"${longText(row, "Meaning")}"`,
        `cue-sheet/hooks/q${row}`,
        // The last column is the one the report could not reach.
        `"LAST-COLUMN ${row}: ${longText(row, "Note")}"`,
      ].join(",")
    )
  }
  return lines.join("\n")
}
