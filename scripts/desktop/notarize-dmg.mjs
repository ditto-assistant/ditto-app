// Notarize and staple the signed DMG (DITTO-2435).
//
// electron-builder notarizes and staples Ditto.app, but the DMG around it is
// the file people download, and Gatekeeper assesses that quarantined disk
// image before anyone reaches the app. An unsigned or un-notarized DMG is
// refused ("Apple could not verify ... is free of malware") even though the
// app inside is fine. stage-desktop-package.mjs has electron-builder sign the
// DMG with the same Developer ID; this submits that DMG to Apple's notary
// service, staples the ticket to it so the check also passes offline, and
// confirms Gatekeeper's verdict.
//
// Usage: node scripts/desktop/notarize-dmg.mjs <path.dmg>
// Credentials come from the same environment electron-builder uses for the
// app: APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, or
// APPLE_API_KEY (path to the .p8) + APPLE_API_KEY_ID + APPLE_API_ISSUER.
// Credentials are passed only to notarytool and never printed.
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { basename } from "node:path"

const XCRUN = "/usr/bin/xcrun"
const CODESIGN = "/usr/bin/codesign"
const SPCTL = "/usr/sbin/spctl"

const fail = (message) => {
  console.error(`::error::${message}`)
  process.exit(1)
}

const dmg = process.argv[2]
if (process.argv.length !== 3 || !dmg?.endsWith(".dmg"))
  fail("usage: node scripts/desktop/notarize-dmg.mjs <path.dmg>")
if (!existsSync(dmg)) fail(`DMG not found: ${dmg}`)
const name = basename(dmg)

// Never surface spawn errors directly: Node attaches the argument vector,
// which carries notarytool credentials.
const run = (command, args) => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error)
    fail(`${basename(command)} could not run (${result.error.code ?? "error"})`)
  return {
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
    stdout: result.stdout ?? "",
  }
}

const env = process.env
// Same precedence as electron-builder's notarization of the app.
let credentials
if (env.APPLE_ID || env.APPLE_APP_SPECIFIC_PASSWORD) {
  if (!(env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID))
    fail(
      "APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID must all be set"
    )
  credentials = [
    "--apple-id",
    env.APPLE_ID,
    "--password",
    env.APPLE_APP_SPECIFIC_PASSWORD,
    "--team-id",
    env.APPLE_TEAM_ID,
  ]
} else if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
  if (!existsSync(env.APPLE_API_KEY))
    fail("APPLE_API_KEY must be the path to the App Store Connect .p8 key")
  credentials = [
    "--key",
    env.APPLE_API_KEY,
    "--key-id",
    env.APPLE_API_KEY_ID,
    "--issuer",
    env.APPLE_API_ISSUER,
  ]
} else {
  fail("Notarization credentials are missing; the DMG cannot be notarized.")
}

// Refuse before a slow upload: the notary service needs a Developer ID
// signature with a secure timestamp on the container it staples.
const verify = run(CODESIGN, ["--verify", "--strict", "--verbose=2", dmg])
if (verify.status !== 0) {
  console.error(verify.output)
  fail(`${name} is not validly signed; was dmg.sign enabled?`)
}
const signature = run(CODESIGN, ["-dv", "--verbose=4", dmg]).output
if (!/^Authority=Developer ID Application: /m.test(signature))
  fail(`${name} is not signed with a Developer ID Application certificate`)
if (!/^Timestamp=/m.test(signature))
  fail(`${name} signature has no secure timestamp`)
const team = /^TeamIdentifier=(\S+)$/m.exec(signature)?.[1]
console.log(`${name}: signed by team ${team}; submitting for notarization`)

const submit = run(XCRUN, [
  "notarytool",
  "submit",
  dmg,
  ...credentials,
  "--wait",
  "--timeout",
  "45m",
  "--output-format",
  "json",
])
let outcome
try {
  outcome = JSON.parse(submit.stdout)
} catch {
  console.error(submit.output)
  fail(`notarytool did not return a result for ${name}`)
}
console.log(
  `${name}: notarization ${outcome.id ?? "(no id)"} ${outcome.status ?? "(no status)"}`
)
if (outcome.status !== "Accepted") {
  // The log lists the rejected files and reasons; it holds no credentials.
  if (/^[0-9a-f-]{36}$/i.test(outcome.id ?? "")) {
    const log = run(XCRUN, ["notarytool", "log", outcome.id, ...credentials])
    console.error(log.output)
  } else console.error(submit.output)
  fail(`Apple did not accept ${name} for notarization`)
}

// The ticket can take a moment to become fetchable after acceptance.
let stapled
for (let attempt = 1; attempt <= 5; attempt++) {
  stapled = run(XCRUN, ["stapler", "staple", dmg])
  if (stapled.status === 0) break
  console.error(
    `stapler attempt ${attempt} failed (exit ${stapled.status}); retrying`
  )
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000)
}
if (stapled.status !== 0) {
  console.error(stapled.output)
  fail(`Could not staple the notarization ticket to ${name}`)
}
const validate = run(XCRUN, ["stapler", "validate", dmg])
if (validate.status !== 0) {
  console.error(validate.output)
  fail(`The stapled ticket on ${name} does not validate`)
}

// Gatekeeper's own verdict on the container a browser download quarantines.
const assess = run(SPCTL, [
  "--assess",
  "--type",
  "open",
  "--context",
  "context:primary-signature",
  "--verbose=2",
  dmg,
])
console.log(assess.output)
if (
  assess.status !== 0 ||
  !/^source=Notarized Developer ID$/m.test(assess.output)
)
  fail(`Gatekeeper does not accept ${name} as notarized Developer ID software`)
console.log(`${name}: signed, notarized and stapled`)
