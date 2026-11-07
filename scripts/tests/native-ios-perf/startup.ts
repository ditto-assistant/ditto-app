// Cold and warm startup samples for the real Capacitor app on a booted iOS
// simulator. Requires: the App scheme installed and signed in on the device,
// and ios_webkit_debug_proxy attached to the simulator's webinspectord socket
// (see README.md next to this file). Writes one JSON line per sample.
//
//   node --experimental-strip-types scripts/tests/native-ios-perf/startup.ts \
//     --device <udid> --mode cold --samples 10 --out .tmp/perf/cold.jsonl
//
// cold: terminate the process, relaunch it, attach as soon as the WKWebView
//       becomes inspectable, and time shell/composer readiness.
// warm: send the app to the background (open Settings), wait, foreground it,
//       and time readiness after resume plus requests issued on resume.

import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { parseArgs } from "node:util"

import { samplerInstallSource, samplerReadSource } from "./pageSampler"
import type { SamplerState } from "./pageSampler"
import { listPages, WebKitPage } from "./webkitInspector"

const { values } = parseArgs({
  options: {
    device: { type: "string" },
    bundle: { type: "string", default: "ai.heyditto.assistant" },
    mode: { type: "string", default: "cold" },
    samples: { type: "string", default: "10" },
    out: { type: "string" },
    port: { type: "string", default: "9222" },
    settle: { type: "string", default: "4000" },
    timeout: { type: "string", default: "45000" },
  },
})
const device = values.device
if (!device) throw new Error("--device <udid> is required")
const mode = values.mode
if (mode !== "cold" && mode !== "warm")
  throw new Error("--mode is cold or warm")
const samples = Number(values.samples)
const port = Number(values.port)
const settleMs = Number(values.settle)
const timeoutMs = Number(values.timeout)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const simctl = (...args: string[]) =>
  execFileSync("xcrun", ["simctl", ...args], {
    encoding: "utf8",
    timeout: 60_000,
  }).trim()

type ReadResult = {
  timeOrigin: number
  now: number
  href: string
  nav: { domContentLoaded: number; load: number } | null
  paint: Record<string, number>
  probe: SamplerState | null
  resources: Array<{
    host: string
    path: string
    method?: string
    status?: number | string | null
    start: number
    end: number | null
    type: string
  }>
  scriptCount: number
}

async function attach(pid: string | null, deadline: number) {
  while (Date.now() < deadline) {
    const pages = await listPages(port)
    const page = pages.find(
      (candidate) =>
        candidate.url.startsWith("capacitor://") &&
        (pid === null || candidate.appId === `PID:${pid}`)
    )
    if (page)
      return { page: await WebKitPage.connect(page), attachedAt: Date.now() }
    await sleep(20)
  }
  throw new Error("WKWebView never became inspectable")
}

async function waitForUsable(
  page: WebKitPage,
  since: number,
  deadline: number
) {
  while (Date.now() < deadline) {
    const probe = await page.evaluate<SamplerState | null>(
      "window.__dittoPerfProbe ?? null"
    )
    const usable = probe?.marks.composerUsable
    if (usable !== undefined && usable >= since) return true
    await sleep(100)
  }
  return false
}

async function coldSample(index: number) {
  try {
    simctl("terminate", device!, values.bundle!)
  } catch {
    // Not running.
  }
  await sleep(2_000)
  const launchedAt = Date.now()
  const launchOutput = simctl("launch", device!, values.bundle!)
  const pid = launchOutput.split(":").pop()?.trim() ?? null
  const deadline = launchedAt + timeoutMs
  const { page, attachedAt } = await attach(pid, deadline)
  try {
    await page.evaluate(samplerInstallSource())
    const usable = await waitForUsable(page, 0, deadline)
    await sleep(settleMs)
    const read = await page.evaluate<ReadResult>(samplerReadSource())
    return {
      sample: index,
      mode: "cold",
      pid,
      usable,
      launchToNavigationStartMs: Math.round(read.timeOrigin - launchedAt),
      launchToAttachMs: attachedAt - launchedAt,
      ...summarize(read, 0),
    }
  } finally {
    page.close()
  }
}

const warm: { page: WebKitPage | null } = { page: null }

async function warmSample(index: number) {
  if (!warm.page) {
    warm.page = (await attach(null, Date.now() + timeoutMs)).page
    await warm.page.evaluate(samplerInstallSource())
  }
  const page = warm.page
  // Read the clock origin while the app is foreground: WebKit suspends the
  // page's JavaScript in the background, so an evaluate there never returns.
  // The simulator shares the host wall clock, so host epoch maps directly.
  const { timeOrigin } = await page.evaluate<ReadResult>(samplerReadSource())
  simctl("launch", device!, "com.apple.Preferences")
  await sleep(8_000)
  const resumedAt = Date.now()
  simctl("launch", device!, values.bundle!)
  // performance.now() in the page at the moment of the launch command.
  const resumeInPage = resumedAt - timeOrigin
  const usable = await waitForUsable(page, resumeInPage, resumedAt + timeoutMs)
  await sleep(settleMs)
  const read = await page.evaluate<ReadResult>(samplerReadSource())
  const visible = read.probe?.visibleAt.filter((at) => at >= resumeInPage)[0]
  return {
    sample: index,
    mode: "warm",
    usable,
    resumeToVisibleMs:
      visible === undefined ? null : Math.round(visible - resumeInPage),
    ...summarize(read, resumeInPage),
  }
}

function summarize(read: ReadResult, since: number) {
  const marks = read.probe?.marks ?? {}
  const rel = (value: number | undefined) =>
    value === undefined || value < since ? null : Math.round(value - since)
  const usableAt = marks.composerUsable
  const requests = read.resources.filter((entry) => entry.start >= since)
  const beforeUsable =
    usableAt === undefined
      ? requests
      : requests.filter((entry) => entry.start <= usableAt)
  return {
    href: read.href,
    firstContentfulPaintMs:
      since === 0 ? (read.paint["first-contentful-paint"] ?? null) : null,
    domContentLoadedMs:
      since === 0 ? (read.nav?.domContentLoaded ?? null) : null,
    shellMs: rel(marks.shell),
    composerPresentMs: rel(marks.composerPresent),
    composerUsableMs: rel(usableAt),
    trueAtInstall: read.probe?.trueAtInstall ?? [],
    // Null for warm samples, whose sampler was installed before the resume.
    samplerInstalledMs: rel(read.probe?.installedAt),
    requestCount: requests.length,
    requestsBeforeUsable: beforeUsable.length,
    frameGaps: (read.probe?.frameGaps ?? [])
      .filter((gap) => gap.at >= since)
      .map((gap) => ({ at: Math.round(gap.at - since), gap: gap.gap })),
    requests: requests.map((entry) => ({
      ...entry,
      start: Math.round(entry.start - since),
      end: entry.end === null ? null : Math.round(entry.end - since),
    })),
  }
}

for (let index = 1; index <= samples; index++) {
  const result =
    mode === "cold" ? await coldSample(index) : await warmSample(index)
  const line = JSON.stringify({
    at: new Date().toISOString(),
    device,
    ...result,
  })
  if (values.out) appendFileSync(values.out, `${line}\n`)
  const {
    requests: _requests,
    frameGaps,
    ...headline
  } = result as Record<string, unknown> & {
    requests: unknown
    frameGaps: unknown[]
  }
  console.log(JSON.stringify({ ...headline, frameGapCount: frameGaps.length }))
}
warm.page?.close()
