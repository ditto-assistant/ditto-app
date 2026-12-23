#!/usr/bin/env bun
/**
 * Summarize simulator-chrome-interactivity.ts records (CI_OUT JSONL).
 *
 *   bun scripts/tests/summarize-chrome-interactivity.ts a.jsonl [b.jsonl ...]
 *
 * Prints, per target, scenario and profile:
 *   - controls: contexts (valid), first visible response from the switch or
 *     first paint (median and range), held/blocked/missed attempts summed,
 *     clicks until a response (median), click-to-visible of the responding
 *     click (median / max) and the worst input delay;
 *   - switches (switch scenarios only; every context makes the same switch,
 *     so all controls' contexts count): when the header names the target,
 *     when its agent rows show, when every query is idle, long tasks and
 *     total blocking time from the switch to idle, and the mocked requests
 *     started in that window, grouped by path with ids folded.
 *
 * Medians use every valid context; nothing is dropped. Invalid contexts are
 * counted and their errors listed.
 */
import { readFileSync } from "node:fs"

import type {
  Attempt,
  SwitchReport,
  SwitchRequest,
} from "./simulator-chrome-interactivity"

interface Rec {
  target: string
  sha?: string
  scenario: string
  profile: string
  run: number
  control: string
  ok: boolean
  error?: string
  timeToFirstResponseMs: number | null
  respondingClickToVisibleMs: number | null
  contentAfterFirstClickMs?: number | null
  attempts: Attempt[]
  counts: Record<string, number>
  switch?: SwitchReport
}

/**
 * One JSONL file's records. The probe appends a record as each context
 * finishes, so an interrupted run can end on a truncated line: a line that
 * does not parse is reported by file and line number and skipped, and every
 * other record is still summarized.
 */
export function parseRecords(
  text: string,
  file: string
): { records: Rec[]; skipped: string[] } {
  const records: Rec[] = []
  const skipped: string[] = []
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line) as Rec)
    } catch (error) {
      skipped.push(
        `${file}:${index + 1}: unparseable line skipped (${String(error).slice(0, 120)})`
      )
    }
  }
  return { records, skipped }
}

/** The largest finite value, or null when there is none to report. */
export function maxFinite(values: readonly (number | null | undefined)[]) {
  const present = values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value)
  )
  return present.length ? Math.max(...present) : null
}

const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const fmt = (value: number | null | undefined, unit = "") =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "-"
    : `${Math.round(value)}${unit}`
const range = (values: number[]) =>
  values.length
    ? `${fmt(median(values))} (${fmt(Math.min(...values))}-${fmt(Math.max(...values))})`
    : "-"
const finite = (values: (number | null | undefined)[]): number[] =>
  values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value)
  )

/** Fold ids out of a mocked API path so one request kind groups together. */
export function requestKind(path: string): string {
  return path
    .split("/")
    .map((segment) =>
      /^(external:|app_|ses_|thr_|pair_)/.test(segment) ||
      /[0-9a-f]{8,}/i.test(segment) ||
      /^\d{3,}$/.test(segment) ||
      (segment.length > 24 && /\d/.test(segment))
        ? ":id"
        : segment
    )
    .join("/")
}

function main(files: string[]) {
  const records: Rec[] = []
  for (const file of files) {
    const parsed = parseRecords(readFileSync(file, "utf8"), file)
    records.push(...parsed.records)
    for (const line of parsed.skipped) console.error(line)
  }
  const groups = new Map<string, Rec[]>()
  for (const record of records) {
    const key = [record.target, record.scenario, record.profile].join(" | ")
    groups.set(key, [...(groups.get(key) ?? []), record])
  }

  for (const [key, group] of groups) {
    const shas = [...new Set(group.map((r) => r.sha).filter(Boolean))]
    console.log(`\n## ${key}${shas.length ? ` (sha ${shas.join(", ")})` : ""}`)
    const invalid = group.filter((r) => !r.ok)
    console.log(
      `contexts ${group.length}, valid ${group.length - invalid.length}${invalid.length ? `; invalid: ${invalid.map((r) => `${r.control}#${r.run} ${String(r.error).slice(0, 80)}`).join("; ")}` : ""}`
    )
    console.log(
      "| control | contexts | first response ms | held / blocked / missed | clicks | responding click-to-visible p50 / max ms | max input delay ms | content after first click p50 ms |"
    )
    console.log("|---|---|---|---|---|---|---|---|")
    const controls = [...new Set(group.map((r) => r.control))]
    for (const control of controls) {
      const rows = group.filter((r) => r.control === control)
      const valid = rows.filter((r) => r.ok)
      const sum = (name: string) =>
        rows.reduce((total, r) => total + (r.counts?.[name] ?? 0), 0)
      const c2v = finite(valid.map((r) => r.respondingClickToVisibleMs))
      console.log(
        `| ${control} | ${rows.length} (${valid.length}) | ${range(finite(valid.map((r) => r.timeToFirstResponseMs)))} | ${sum("held")} / ${sum("blocked")} / ${sum("missed")} | ${fmt(median(valid.map((r) => r.attempts.length)))} | ${fmt(median(c2v))} / ${fmt(c2v.length ? Math.max(...c2v) : null)} | ${fmt(maxFinite(rows.flatMap((r) => r.attempts.map((a) => a.inputDelayMs))))} | ${fmt(median(finite(valid.map((r) => r.contentAfterFirstClickMs))))} |`
      )
    }
    const switches = group
      .map((r) => r.switch)
      .filter((s): s is SwitchReport => !!s)
    if (!switches.length) continue
    console.log(
      `\nswitch (${switches.length} contexts, mode ${[...new Set(switches.map((s) => s.mode))].join("/")}, target ${[...new Set(switches.map((s) => s.target))].join("/")}):`
    )
    console.log(
      `  header names target ms ${range(finite(switches.map((s) => s.labelMs)))} [missing ${switches.filter((s) => s.labelMs === null).length}]`
    )
    console.log(
      `  target agent rows ms   ${range(finite(switches.map((s) => s.rowsMs)))} [missing ${switches.filter((s) => s.rowsMs === null).length}]`
    )
    console.log(
      `  all queries idle ms    ${range(finite(switches.map((s) => s.settledMs)))} [missing ${switches.filter((s) => s.settledMs === null).length}]`
    )
    console.log(
      `  long tasks to idle     count ${range(switches.map((s) => s.tasks.count))}; max ${range(switches.map((s) => s.tasks.maxMs))}; TBT ${range(switches.map((s) => s.tasks.tbtMs))}`
    )
    console.log(
      `  requests to idle       ${range(switches.map((s) => s.requests.length))} per switch; decoded KB ${range(switches.map((s) => s.requests.reduce((t, q) => t + (q.bytes ?? 0), 0) / 1024))}`
    )
    const longFetches = new Map<string, number[]>()
    for (const s of switches)
      for (const span of s.fetching ?? [])
        longFetches.set(span.key, [
          ...(longFetches.get(span.key) ?? []),
          span.toMs - span.fromMs,
        ])
    const slowest = [...longFetches.entries()]
      .map(([key, spans]) => ({
        key,
        n: spans.length,
        p50: median(spans) ?? 0,
      }))
      .filter((row) => row.p50 >= 1000)
      .sort((a, b) => b.p50 - a.p50)
    if (slowest.length) {
      console.log("  queries fetching >= 1 s while waiting for idle:")
      for (const row of slowest.slice(0, 10))
        console.log(
          `    ${row.key} in ${row.n}/${switches.length}, seen fetching ${fmt(row.p50)} ms p50`
        )
    }
    const kinds = new Map<string, SwitchRequest[][]>()
    switches.forEach((s, index) => {
      for (const request of s.requests) {
        const kind = requestKind(request.path)
        const perSwitch = kinds.get(kind) ?? switches.map(() => [])
        perSwitch[index].push(request)
        kinds.set(kind, perSwitch)
      }
    })
    const ranked = [...kinds.entries()]
      .map(([kind, perSwitch]) => ({
        kind,
        n: median(perSwitch.map((list) => list.length)) ?? 0,
        present: perSwitch.filter((list) => list.length).length,
        kb:
          median(
            perSwitch.map(
              (list) => list.reduce((t, q) => t + (q.bytes ?? 0), 0) / 1024
            )
          ) ?? 0,
        firstAt: median(finite(perSwitch.map((list) => list[0]?.atMs ?? null))),
        ms: median(finite(perSwitch.flatMap((list) => list.map((q) => q.ms)))),
        aborted: perSwitch.flat().filter((q) => q.aborted).length,
      }))
      .sort((a, b) => b.kb - a.kb || b.n - a.n)
    console.log(
      "  | request kind | in switches | per switch p50 | decoded KB p50 | first start ms p50 | duration ms p50 | aborted |"
    )
    console.log("  |---|---|---|---|---|---|---|")
    for (const row of ranked.slice(0, 30))
      console.log(
        `  | ${row.kind} | ${row.present}/${switches.length} | ${row.n} | ${row.kb.toFixed(1)} | ${fmt(row.firstAt)} | ${fmt(row.ms)} | ${row.aborted} |`
      )
  }
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (!files.length) {
    console.error("usage: summarize-chrome-interactivity.ts file.jsonl ...")
    process.exit(2)
  }
  main(files)
}
