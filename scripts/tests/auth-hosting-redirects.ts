/** Real Firebase Hosting emulator oracle; all requests stop at the 302 response. */
import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  type AuthHealthFetch,
  productionConsentConfig,
} from "../auth/configure-hosting-redirects"
import {
  emulatorOutput,
  type ProbeReport,
  readProbeReport,
} from "./authHostingProbeReport"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const marker = "DITTO_LEGACY_PWA_FIXTURE"
const paths = [
  "/oauth/consent?client_id=opaque&redirect_uri=https%3A%2F%2Fclient.example%2Freturn%3Fa%3D1%26b%3Dx%252By&state=a%2Bb%2F%3D%26&code_challenge=challenge_123&scope=a%20b&scope=duplicate&nonce=%E2%9C%93",
  "/oauth/consent",
  "/apps/consent/req_AZ-09?state=first%2Bsecond%26tail&client_id=app_1",
  "/apps/consent/req_2?state=one&state=two&nonce=%E2%9C%93",
]

async function probe(): Promise<void> {
  const base = process.env.AUTH_HOSTING_BASE_URL!
  const reportPath = process.env.AUTH_HOSTING_REPORT!
  const report: ProbeReport = { passed: false, redirects: [], unchanged: [] }
  try {
    for (const path of paths) {
      const response = await fetch(base + path, { redirect: "manual" })
      const location = response.headers.get("Location")
      const body = await response.text()
      report.redirects.push({
        path,
        status: response.status,
        location,
        legacyShell: body.includes(marker),
      })
      assert.equal(
        response.status,
        302,
        "legacy consent must redirect before serving PWA HTML"
      )
      assert.ok(location)
      const source = new URL(path, base)
      const target = new URL(location)
      assert.equal(target.origin, "https://auth.heyditto.ai")
      assert.equal(target.pathname, source.pathname)
      assert.equal(
        target.search,
        source.search,
        "encoded query must survive Hosting unchanged"
      )
      assert.deepEqual([...target.searchParams], [...source.searchParams])
      assert.equal(body.includes(marker), false)
    }
    for (const path of [
      "/oauth/consent/extra",
      "/oauth/desktop-sign-in",
      "/apps/consent",
      "/apps/consent/req/extra",
      "/apps/consent-other/req",
      "/chat/thread-1",
      "/login",
    ]) {
      const response = await fetch(base + path, { redirect: "manual" })
      assert.equal(response.status, 200, path)
      assert.equal(response.headers.get("Location"), null, path)
      assert.equal(response.headers.get("Cache-Control"), "no-store", path)
      assert.ok((await response.text()).includes(marker), path)
      report.unchanged.push(path)
    }
    report.passed = true
  } catch (error) {
    report.error = error instanceof Error ? error.message : "Probe failed"
    throw error
  } finally {
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n")
  }
}

async function unusedPorts(): Promise<number[]> {
  const servers = [createServer(), createServer(), createServer()]
  try {
    return await Promise.all(
      servers.map(
        (server) =>
          new Promise<number>((resolvePort, reject) => {
            server.once("error", reject)
            server.listen(0, "127.0.0.1", () => {
              const address = server.address()
              assert.ok(address && typeof address !== "string")
              resolvePort(address.port)
            })
          })
      )
    )
  } finally {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolveClose) =>
            server.close(() => resolveClose())
          )
      )
    )
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--probe")) return probe()
  mkdirSync(join(repoRoot, ".tmp"), { recursive: true })
  const output = mkdtempSync(join(repoRoot, ".tmp/auth-hosting-"))
  const original = readFileSync(join(repoRoot, "firebase.json"), "utf8")
  const healthy = (async () =>
    Response.json({
      service: "ditto-auth",
      rendering: "solid-2-ssr",
    })) as AuthHealthFetch
  for (const control of ["baseline", "generated"] as const) {
    const fixture = join(output, control)
    mkdirSync(join(fixture, "build"), { recursive: true })
    writeFileSync(
      join(fixture, "build/index.html"),
      `<html><body>${marker}</body></html>`
    )
    const config = JSON.parse(
      await productionConsentConfig(original, control === "generated", healthy)
    )
    // npx applies the nearest package.json, and this repository's dependency
    // overrides stop it from installing firebase-tools.
    writeFileSync(join(fixture, "package.json"), "{}\n")
    const [hostingPort, hubPort, loggingPort] = await unusedPorts()
    config.emulators = {
      hosting: { host: "127.0.0.1", port: hostingPort },
      hub: { host: "127.0.0.1", port: hubPort },
      logging: { host: "127.0.0.1", port: loggingPort },
      ui: { enabled: false },
      singleProjectMode: true,
    }
    writeFileSync(
      join(fixture, "firebase.json"),
      JSON.stringify(config, null, 2) + "\n"
    )
    const reportPath = join(fixture, "report.json")
    const result = spawnSync(
      "npx",
      [
        "--yes",
        "firebase-tools@15.30.0",
        "emulators:exec",
        "--only",
        "hosting",
        "--project",
        "demo-ditto-auth-hosting",
        "--config",
        join(fixture, "firebase.json"),
        "bun '" +
          fileURLToPath(import.meta.url).replace(/'/g, "'\\''") +
          "' --probe",
      ],
      {
        cwd: fixture,
        env: {
          ...process.env,
          CI: "1",
          FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true",
          AUTH_HOSTING_BASE_URL: `http://127.0.0.1:${hostingPort}`,
          AUTH_HOSTING_REPORT: reportPath,
        },
        encoding: "utf8",
        timeout: 180_000,
        maxBuffer: 4 * 1024 * 1024,
      }
    )
    const logPath = join(fixture, "emulator.log")
    writeFileSync(logPath, emulatorOutput(result))
    const report = readProbeReport(reportPath, result, logPath)
    if (control === "baseline") {
      assert.notEqual(
        result.status,
        0,
        "positive redirect oracle must fail on unchanged preview config"
      )
      assert.ok(report.redirects[0], `${report.error}\nFull log: ${logPath}`)
      assert.equal(report.redirects[0].status, 200)
      assert.equal(report.redirects[0].legacyShell, true)
      assert.match(report.error!, /legacy consent must redirect/)
    } else {
      assert.equal(result.status, 0, report.error || result.stderr)
      assert.equal(report.passed, true)
      assert.equal(report.redirects.length, paths.length)
      assert.equal(report.unchanged.length, 7)
    }
  }
  assert.equal(
    readFileSync(join(repoRoot, "firebase.json"), "utf8"),
    original,
    "repository preview config must remain byte-identical"
  )
  console.log(
    JSON.stringify({
      passed: true,
      emulator: "firebase-tools@15.30.0",
      redirects: 4,
      unchanged: 7,
      negativeControl: "baseline served PWA and failed redirect oracle",
      output,
    })
  )
}

await main()
