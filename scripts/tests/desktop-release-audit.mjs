// Static audit of the macOS desktop release path (docs/desktop-release.md).
// It checks the contracts a reviewer would otherwise have to re-derive: the
// DMG is built from the immutable snapshot (never the web app's node_modules),
// signing is opt-in but enforceable, the hardened-runtime entitlements stay
// minimal, AGPL helpers are refused, and the release workflow only ever
// creates a draft on the public download host when someone dispatches it.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse } from "yaml"

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n")
const failures = []
const check = (condition, message) => {
  if (!condition) failures.push(message)
}

const pkg = JSON.parse(read("package.json"))
check(
  pkg.scripts["desktop:dist"] ===
    "bun run desktop:build && node scripts/stage-desktop-package.mjs --release",
  "desktop:dist must package from the immutable snapshot with --release"
)
check(
  !Object.values(pkg.scripts).some((script) =>
    /(^|&& )electron-builder\b/.test(script)
  ),
  "no script may run electron-builder from the repository root (it would package the web app's node_modules)"
)
check(
  !("desktop:build:google-messages" in pkg.scripts),
  "the AGPL Google Messages bridge must not be buildable for the desktop app"
)

const stage = read("scripts/stage-desktop-package.mjs")
for (const [snippet, reason] of [
  ['process.argv.includes("--release")', "select release mode explicitly"],
  ['{ target: "dmg", arch: ["arm64"] }', "build the Apple silicon DMG"],
  [
    'DITTO_DESKTOP_REQUIRE_SIGNING === "true"',
    "fail when signing is required but unavailable",
  ],
  ["config.mac.hardenedRuntime = true", "sign with the hardened runtime"],
  ["config.mac.notarize = notarizing", "notarize when credentials exist"],
  ["ditto-google-messages-bridge", "refuse a stale AGPL bridge binary"],
  ['"--publish",\n    "never"', "never publish from electron-builder"],
  [
    "env: { ...env, PATH: builderPath }",
    "keep node_modules/.bin (the @heyditto/cli `ditto`) off the notarization PATH",
  ],
])
  check(stage.includes(snippet), `stage-desktop-package.mjs must ${reason}`)

const builder = parse(read("electron-builder.yml"))
check(
  builder.mac?.identity === null,
  "electron-builder.yml stays unsigned by default; signing is injected by the release stage"
)
check(
  !JSON.stringify(builder.extraResources ?? []).includes("google-messages"),
  "electron-builder.yml must not package the Google Messages bridge"
)

const entitlements = read("desktop/entitlements.mac.plist")
const granted = [...entitlements.matchAll(/<key>([^<]+)<\/key>/g)]
  .map((m) => m[1])
  .sort()
assert.ok(
  granted.length > 0,
  "desktop/entitlements.mac.plist has no entitlements"
)
check(
  JSON.stringify(granted) ===
    JSON.stringify([
      "com.apple.security.cs.allow-jit",
      "com.apple.security.cs.allow-unsigned-executable-memory",
      "com.apple.security.cs.disable-library-validation",
      "com.apple.security.device.audio-input",
    ]),
  `hardened-runtime entitlements changed (${granted.join(", ")}); review and update this audit deliberately`
)

const workflow = parse(read(".github/workflows/desktop-release.yml"))
const triggers = Object.keys(workflow.on ?? workflow[true] ?? {})
check(
  JSON.stringify(triggers) === JSON.stringify(["workflow_dispatch"]),
  "the desktop release workflow must be manual only (DITTO-843 cost pause)"
)
check(
  workflow.permissions?.contents === "read",
  "the release workflow token stays read-only"
)
check(
  workflow.on.workflow_dispatch.inputs.signed.default === true,
  "releases must require signing by default"
)
const steps = workflow.jobs.build.steps.map((step) => step.run ?? "").join("\n")
for (const [snippet, reason] of [
  ["bun install --frozen-lockfile", "install from the lockfile"],
  ["bun run desktop:dist", "build through desktop:dist"],
  ["hdiutil verify", "verify the DMG"],
  ["codesign --verify --deep --strict", "verify the signature"],
  ["xcrun stapler validate", "verify the notarization ticket"],
  ["shasum -a 256", "publish checksums"],
  ["--draft", "create only a draft release"],
  [
    "-R ditto-assistant/ditto-desktop-releases",
    "upload to the public download host",
  ],
])
  check(steps.includes(snippet), `desktop-release.yml must ${reason}`)

if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`)
  process.exit(1)
}
console.log("Desktop release audit passed")
