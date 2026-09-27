/**
 * Verdict for the simulator coverage check: combine the static inventory, the
 * probe results and the allowlist, and decide pass/fail. Pure so it can be
 * unit-tested against fixtures.
 */
import type { AppEndpoint, ExtractResult, NakedRequest } from "./extract"
import type { ProbeResult } from "./probe"

export interface EndpointAllow {
  method: string
  path: string
  reason: string
}

export interface NakedAllow {
  file: string
  kind: string
  target: string
  reason: string
}

export interface UnresolvedAllow {
  file: string
  text: string
  reason: string
}

export interface CoverageAllowlist {
  endpoints: EndpointAllow[]
  naked: NakedAllow[]
  unresolved: UnresolvedAllow[]
}

export interface CoverageReport {
  counts: {
    files: number
    sinkCalls: number
    endpoints: number
    backed: number
    allowlisted: number
    missing: number
    naked: number
    nakedAllowlisted: number
    nakedMissing: number
    unresolved: number
    unresolvedAllowlisted: number
    unresolvedMissing: number
    stale: number
    invalid: number
  }
  missing: Array<AppEndpoint & { escaped: string[] }>
  allowlisted: Array<AppEndpoint & { reason: string }>
  nakedMissing: NakedRequest[]
  unresolvedMissing: ExtractResult["unresolved"]
  stale: string[]
  invalid: string[]
  ok: boolean
}

const MIN_REASON = 12

/** `/a/:id/b` and `/a/:userId/b` are the same route. */
export const canonicalPath = (path: string): string =>
  path.replace(/\/:[^/]+/g, "/:")

const endpointKey = (method: string, path: string) =>
  `${method.toUpperCase()} ${canonicalPath(path)}`

export function emptyAllowlist(): CoverageAllowlist {
  return { endpoints: [], naked: [], unresolved: [] }
}

export function buildReport(
  extract: ExtractResult,
  probe: ProbeResult[],
  allowlist: CoverageAllowlist
): CoverageReport {
  const invalid: string[] = []
  const reasonOK = (reason: unknown) =>
    typeof reason === "string" && reason.trim().length >= MIN_REASON
  for (const entry of allowlist.endpoints)
    if (!reasonOK(entry.reason))
      invalid.push(`endpoint ${entry.method} ${entry.path}: missing reason`)
  for (const entry of allowlist.naked)
    if (!reasonOK(entry.reason))
      invalid.push(`naked ${entry.file} ${entry.kind}: missing reason`)
  for (const entry of allowlist.unresolved)
    if (!reasonOK(entry.reason))
      invalid.push(`unresolved ${entry.file}: missing reason`)

  const probeByKey = new Map<string, ProbeResult>()
  for (const result of probe)
    probeByKey.set(
      `${endpointKey(result.method, result.path)} ${result.layer}`,
      result
    )

  const allowByKey = new Map<string, EndpointAllow>()
  for (const entry of allowlist.endpoints)
    allowByKey.set(endpointKey(entry.method, entry.path), entry)
  const usedAllow = new Set<EndpointAllow>()

  const missing: CoverageReport["missing"] = []
  const allowlisted: CoverageReport["allowlisted"] = []
  let backed = 0
  for (const endpoint of extract.endpoints) {
    const result = probeByKey.get(
      `${endpointKey(endpoint.method, endpoint.path)} ${endpoint.layer}`
    )
    const allow =
      allowByKey.get(endpointKey(endpoint.method, endpoint.path)) ??
      allowByKey.get(endpointKey("*", endpoint.path))
    if (result?.backed) {
      backed++
      continue
    }
    if (allow) {
      usedAllow.add(allow)
      allowlisted.push({ ...endpoint, reason: allow.reason })
      continue
    }
    missing.push({
      ...endpoint,
      escaped: result?.escaped ?? ["endpoint was not probed"],
    })
  }

  const stale: string[] = []
  for (const entry of allowlist.endpoints)
    if (!usedAllow.has(entry))
      stale.push(
        `endpoint ${entry.method} ${entry.path} is backed or no longer requested`
      )

  const usedNaked = new Set<NakedAllow>()
  const nakedMissing: NakedRequest[] = []
  let nakedAllowlisted = 0
  for (const request of extract.naked) {
    const allow = allowlist.naked.find(
      (entry) =>
        entry.file === request.file &&
        entry.kind === request.kind &&
        entry.target === request.target
    )
    if (allow) {
      usedNaked.add(allow)
      nakedAllowlisted++
    } else {
      nakedMissing.push(request)
    }
  }
  for (const entry of allowlist.naked)
    if (!usedNaked.has(entry))
      stale.push(
        `naked ${entry.kind} in ${entry.file} (${entry.target}) is gone`
      )

  const usedUnresolved = new Set<UnresolvedAllow>()
  const unresolvedMissing: CoverageReport["unresolvedMissing"] = []
  let unresolvedAllowlisted = 0
  for (const call of extract.unresolved) {
    const allow = allowlist.unresolved.find(
      (entry) => entry.file === call.file && entry.text === call.text
    )
    if (allow) {
      usedUnresolved.add(allow)
      unresolvedAllowlisted++
    } else {
      unresolvedMissing.push(call)
    }
  }
  for (const entry of allowlist.unresolved)
    if (!usedUnresolved.has(entry))
      stale.push(`unresolved call in ${entry.file} (${entry.text}) is gone`)

  const counts: CoverageReport["counts"] = {
    files: extract.stats.files,
    sinkCalls: extract.stats.sinkCalls,
    endpoints: extract.endpoints.length,
    backed,
    allowlisted: allowlisted.length,
    missing: missing.length,
    naked: extract.naked.length,
    nakedAllowlisted,
    nakedMissing: nakedMissing.length,
    unresolved: extract.unresolved.length,
    unresolvedAllowlisted,
    unresolvedMissing: unresolvedMissing.length,
    stale: stale.length,
    invalid: invalid.length,
  }
  const ok =
    counts.endpoints > 0 &&
    missing.length === 0 &&
    nakedMissing.length === 0 &&
    unresolvedMissing.length === 0 &&
    stale.length === 0 &&
    invalid.length === 0
  return {
    counts,
    missing,
    allowlisted,
    nakedMissing,
    unresolvedMissing,
    stale,
    invalid,
    ok,
  }
}

export function formatReport(report: CoverageReport): string {
  const lines: string[] = []
  const where = (endpoint: AppEndpoint) =>
    endpoint.sites
      .slice(0, 3)
      .map((site) => `${site.file}:${site.line}`)
      .join(", ") + (endpoint.sites.length > 3 ? ", …" : "")
  if (report.missing.length > 0) {
    lines.push("", "Endpoints with no simulator handler:")
    for (const endpoint of report.missing)
      lines.push(
        `  ${endpoint.method.padEnd(6)} ${endpoint.path}  [${endpoint.layer}]  ${where(endpoint)}`
      )
    lines.push(
      "  Add a handler in src/simulator/ (mockFetchDittoAPI.ts, mockFetch.ts or a",
      "  scenario route), or an entry with a reason in",
      "  src/simulator/coverage-allowlist.json."
    )
  }
  if (report.nakedMissing.length > 0) {
    lines.push("", "Naked network requests outside the sanctioned fetch layer:")
    for (const request of report.nakedMissing)
      lines.push(
        `  ${request.kind.padEnd(14)} ${request.file}:${request.line}  ${request.target}`
      )
    lines.push(
      "  Route them through fetchDittoAPI / fetchWithDittoHeaders so the",
      "  simulator can answer them, or allowlist with a reason."
    )
  }
  if (report.unresolvedMissing.length > 0) {
    lines.push("", "Fetch-layer calls whose URL could not be resolved:")
    for (const call of report.unresolvedMissing)
      lines.push(`  ${call.file}:${call.line}  ${call.text}`)
  }
  if (report.stale.length > 0) {
    lines.push("", "Stale allowlist entries (remove them):")
    for (const entry of report.stale) lines.push(`  ${entry}`)
  }
  if (report.invalid.length > 0) {
    lines.push("", "Invalid allowlist entries:")
    for (const entry of report.invalid) lines.push(`  ${entry}`)
  }
  const c = report.counts
  lines.push(
    "",
    `simulator-coverage: files=${c.files} sinkCalls=${c.sinkCalls} endpoints=${c.endpoints} backed=${c.backed} allowlisted=${c.allowlisted} missing=${c.missing} naked=${c.naked} nakedAllowlisted=${c.nakedAllowlisted} nakedMissing=${c.nakedMissing} unresolved=${c.unresolved} unresolvedAllowlisted=${c.unresolvedAllowlisted} unresolvedMissing=${c.unresolvedMissing} stale=${c.stale} invalid=${c.invalid}`,
    `verdict: ${report.ok ? "PASS" : "FAIL"}${c.endpoints === 0 ? " (no endpoints inspected: extraction is broken)" : ""}`
  )
  return lines.join("\n")
}
