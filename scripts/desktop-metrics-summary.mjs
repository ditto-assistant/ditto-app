#!/usr/bin/env node
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const DEFAULT_METRICS_PATH = "release/desktop/metrics.json"

function parseArgs(argv) {
  const options = {}

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]

    if (arg === "--metrics" && next) {
      options.metricsPath = next
      index += 1
    } else if (arg === "--help") {
      options.help = true
    } else {
      throw new Error(`Unknown desktop metrics summary argument: ${arg}`)
    }
  }

  return options
}

function usage() {
  return `Usage: node scripts/desktop-metrics-summary.mjs [--metrics release/desktop/metrics.json]

Environment metadata:
  DESKTOP_MATRIX_LABEL
`
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return "n/a"

  const mib = value / 1024 / 1024
  return `${mib.toFixed(1)} MiB`
}

function formatValue(value) {
  if (value == null || value === "") return "n/a"
  return String(value).replaceAll("|", "\\|")
}

export function buildDesktopMetricsSummary(metrics, env = process.env) {
  const label = env.DESKTOP_MATRIX_LABEL || process.platform

  return [
    `### Desktop metrics (${formatValue(label)})`,
    "",
    "| Metric | Value |",
    "| ------ | ----- |",
    `| Executable | \`${formatValue(metrics.executable)}\` |`,
    `| App root | \`${formatValue(metrics.appRoot)}\` |`,
    `| App size | ${formatBytes(metrics.appRootBytes)} |`,
    `| Cold start | ${formatValue(metrics.coldStartMs)} ms |`,
    `| Process count | ${formatValue(metrics.processCount)} |`,
    `| RSS | ${formatBytes(metrics.rssBytes)} |`,
    `| Timestamp | ${formatValue(metrics.timestamp)} |`,
    "",
  ].join("\n")
}

export function readDesktopMetrics(path = DEFAULT_METRICS_PATH) {
  return JSON.parse(readFileSync(resolve(path), "utf8"))
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
      console.log(usage())
      process.exit(0)
    }

    const metrics = readDesktopMetrics(
      options.metricsPath ??
        process.env.DITTO_DESKTOP_METRICS_PATH ??
        DEFAULT_METRICS_PATH
    )
    console.log(buildDesktopMetricsSummary(metrics))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
