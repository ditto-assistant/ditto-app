// Static audit of the macOS desktop release path (docs/desktop-release.md).
// It checks the contracts a reviewer would otherwise have to re-derive: the
// DMG is built from the immutable snapshot (never the web app's node_modules),
// signing is opt-in but enforceable, the hardened-runtime entitlements stay
// minimal, AGPL helpers are refused, and the release workflow only ever
// creates a draft on the public download host when someone dispatches it.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse } from "yaml"
import {
  assertAllowedDesktopWrappedURL,
  DEFAULT_DESKTOP_WRAPPED_URL,
} from "../desktop-url-config.mjs"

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
check(
  pkg.scripts["desktop:build:renderer"] ===
    "DITTO_DESKTOP_RENDERER=1 vite build" &&
    pkg.scripts["desktop:build"]?.includes("bun run desktop:build:renderer"),
  "desktop:build must build the local Vite renderer for packaged desktop apps"
)
check(
  pkg.scripts["desktop:build:browser-launcher"] ===
    "node scripts/desktop/build-browser-launcher.mjs" &&
    pkg.scripts["desktop:build"]?.includes(
      "bun run desktop:build:browser-launcher"
    ),
  "desktop:build must build the Ditto Browser.app macOS launcher shim (DITTO-3617)"
)

const stage = read("scripts/stage-desktop-package.mjs")
for (const [snippet, reason] of [
  ['process.argv.includes("--release")', "select release mode explicitly"],
  [
    'existsSync("build/index.html")',
    "require the built web renderer before packaging",
  ],
  [
    'copy("build", join(app, "dist-renderer")',
    "stage the built web renderer inside the app bundle",
  ],
  ['{ target: "dmg", arch: ["arm64"] }', "build the Apple silicon DMG"],
  [
    'DITTO_DESKTOP_REQUIRE_SIGNING === "true"',
    "fail when signing is required but unavailable",
  ],
  ["config.mac.hardenedRuntime = true", "sign with the hardened runtime"],
  [
    "desktop/runtime/native/bin/Ditto Browser.app/Contents/MacOS/DittoBrowser",
    "require Ditto Browser.app before packaging on macOS (DITTO-3617)",
  ],
  [
    'config.mac.sign = join(root, "scripts/desktop/sign-mac.cjs")',
    "sign Ditto Computer Use.app, Ditto Browser.app and sidecars with minimal sidecar entitlements and staple embedded apps (DITTO-3255, DITTO-3617)",
  ],
  ["config.mac.notarize = notarizing", "notarize when credentials exist"],
  [
    "sign: true, writeUpdateInfo: false",
    "sign the downloadable DMG with the Developer ID (DITTO-2435)",
  ],
  [
    '"scripts/desktop/notarize-built-dmg.cjs"',
    "notarize and staple the DMG as soon as it is built (DITTO-2435)",
  ],
  [
    '"stapler",\n      "validate",\n      dmg',
    "refuse a DMG without a stapled ticket (DITTO-2435)",
  ],
  [
    'copy("desktop/installer", installer)',
    "stage branded DMG installer assets inside the immutable snapshot",
  ],
  [
    'background: join(installer, "dmg-background.png")',
    "point dmg.background at the immutable snapshot installer artwork",
  ],
  [
    'badgeIcon: join(app, "public/icons/desktop/icon.icns")',
    "point dmg.badgeIcon at the staged macOS app icon",
  ],
  ["inventory(installer)", "record installer assets in snapshot.json"],
  ["ditto-google-messages-bridge", "refuse a stale AGPL bridge binary"],
  ['"--publish",\n    "never"', "never publish from electron-builder"],
  [
    "config.afterSign = afterSign",
    "run Windows Castlabs EVS VMP signing in afterSign after Authenticode signing",
  ],
  [
    "env: { ...env, PATH: builderPath }",
    "keep node_modules/.bin (the @heyditto/cli `ditto`) off the notarization PATH",
  ],
  [
    '{ from: "node_modules", to: "node_modules", filter: ["**/*"] }',
    "select the staged snapshot node_modules explicitly so electron-builder does not drop @heyditto/cli and @lydell/node-pty",
  ],
  [
    'config.asarUnpack = [\n  "node_modules/**",',
    "unpack staged node_modules beside app.asar",
  ],
])
  check(stage.includes(snippet), `stage-desktop-package.mjs must ${reason}`)

const afterPack = read("scripts/desktop/after-pack-update.cjs")
for (const [snippet, reason] of [
  [
    "verifyPackagedUnpackedModules(context)",
    "fail packaging if app.asar.unpacked is missing @heyditto/cli or @lydell/node-pty",
  ],
  [
    "@heyditto/cli/dist/cli.js",
    "verify the unpacked Ditto CLI entrypoint in afterPack",
  ],
  [
    "ELECTRON_RUN_AS_NODE",
    "smoke-run the unpacked Ditto CLI via the packaged Electron binary",
  ],
])
  check(afterPack.includes(snippet), `after-pack-update.cjs must ${reason}`)

const builder = parse(read("electron-builder.yml"))
check(
  Array.isArray(builder.files) && builder.files.includes("dist-renderer/**"),
  "electron-builder.yml must package dist-renderer/** inside the signed app bundle"
)
check(
  builder.electronDownload?.mirror ===
    "https://github.com/castlabs/electron-releases/releases/download/",
  "electron-builder.yml must download Castlabs Electron for Content Security releases for Widevine CDM support"
)
check(
  builder.mac?.identity === null,
  "electron-builder.yml stays unsigned by default; signing is injected by the release stage"
)
check(
  !JSON.stringify(builder.extraResources ?? []).includes("google-messages"),
  "electron-builder.yml must not package the Google Messages bridge"
)
check(
  typeof builder.mac?.extendInfo?.NSScreenCaptureUsageDescription ===
    "string" &&
    builder.mac.extendInfo.NSScreenCaptureUsageDescription.trim().length > 0,
  "electron-builder.yml must declare NSScreenCaptureUsageDescription for macOS Screen Recording"
)
check(
  JSON.stringify(builder.extraResources ?? []).includes("Ditto Browser.app/**"),
  "electron-builder.yml must bundle Ditto Browser.app in channel-sidecars (DITTO-3617)"
)
check(
  Array.isArray(builder.mac?.extendInfo?.CFBundleURLTypes) &&
    builder.mac.extendInfo.CFBundleURLTypes.some(
      (entry) =>
        Array.isArray(entry?.CFBundleURLSchemes) &&
        entry.CFBundleURLSchemes.includes("ditto")
    ),
  "electron-builder.yml must register the ditto:// URL scheme for Ditto Browser.app handoff (DITTO-3617)"
)
check(
  builder.dmg?.title === "Ditto" &&
    builder.dmg?.format === "ULFO" &&
    builder.dmg?.background === "desktop/installer/dmg-background.png" &&
    builder.dmg?.badgeIcon === "public/icons/desktop/icon.icns" &&
    Array.isArray(builder.dmg?.contents) &&
    builder.dmg.contents.some((entry) => entry?.type === "file") &&
    builder.dmg.contents.some(
      (entry) => entry?.type === "link" && entry?.path === "/Applications"
    ),
  "electron-builder.yml must configure the branded ULFO macOS DMG layout, Retina background, badge icon, and Applications drop link"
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

const sidecarEntitlements = read("desktop/entitlements.sidecar.plist")
const sidecarGranted = [...sidecarEntitlements.matchAll(/<key>([^<]+)<\/key>/g)]
  .map((m) => m[1])
  .sort()
check(
  sidecarGranted.length === 0,
  `desktop/entitlements.sidecar.plist must stay minimal with no relaxed entitlements (found: ${sidecarGranted.join(", ")})`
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
check(
  workflow.concurrency?.group ===
    "${{ inputs.signed_update_qa && 'desktop-signed-update-qa' || inputs.verify_only && 'desktop-verify' || 'desktop-release' }}",
  "isolated signed update QA must not share the production release queue"
)
check(
  workflow.concurrency?.queue === "max",
  "a new desktop dispatch must wait behind running and pending releases"
)
check(
  workflow.concurrency?.["cancel-in-progress"] === false,
  "a new desktop dispatch must leave the running release in progress"
)
check(
  workflow.jobs.build.needs === "superseded" &&
    workflow.jobs.build.if.includes("!cancelled()") &&
    workflow.jobs.build.if.includes("needs.superseded.outputs.by == ''"),
  "a build may be skipped only for a newer queued release, never because the check failed"
)
const steps = workflow.jobs.build.steps.map((step) => step.run ?? "").join("\n")
for (const [snippet, reason] of [
  ["bun install --frozen-lockfile", "install from the lockfile"],
  ["bun run desktop:dist", "build through desktop:dist"],
  ["hdiutil verify", "verify the DMG"],
  [
    'scripts/desktop/verify-signatures.sh" "$app" "$DESKTOP_TEAM_ID"',
    "verify Ditto.app, Ditto Computer Use.app and every sidecar signature and entitlements (DITTO-3255)",
  ],
  [
    'scripts/desktop/verify-signatures.sh" "$zipped_app" "$DESKTOP_TEAM_ID"',
    "verify extracted ZIP Ditto.app, helper and sidecar signatures (DITTO-3255)",
  ],
  [
    'scripts/desktop/verify-dmg.sh" "$PWD/$dmg" "$VERSION" "$DESKTOP_TEAM_ID"',
    "verify the downloadable DMG is signed, notarized and stapled (DITTO-2435)",
  ],
  ["shasum -a 256", "publish checksums"],
  ["--draft", "create only a draft release"],
  [
    "-R ditto-assistant/ditto-desktop-releases",
    "upload to the public download host",
  ],
])
  check(steps.includes(snippet), `desktop-release.yml must ${reason}`)

const buildStep = workflow.jobs.build.steps.find(
  (step) => step.name === "Build, sign and notarize"
)
for (const secretName of [
  "VITE_APP_VERSION",
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
]) {
  check(
    Boolean(buildStep?.env?.[secretName]),
    `desktop-release.yml Build, sign and notarize step must pass ${secretName} for the bundled renderer build`
  )
}

check(
  /^[A-Z0-9]{10}$/.test(workflow.env?.DESKTOP_TEAM_ID ?? ""),
  "desktop-release.yml must pin the expected Apple team"
)

// Gatekeeper judges the quarantined DMG before the app inside, so the DMG
// itself must be signed, notarized and stapled (DITTO-2435).
const notarizeDmg = read("scripts/desktop/notarize-dmg.mjs")
for (const [snippet, reason] of [
  ['"notarytool",\n  "submit"', "submit the DMG to Apple's notary service"],
  ['"--wait"', "wait for Apple's verdict"],
  ['outcome.status !== "Accepted"', "refuse a DMG Apple did not accept"],
  ['["stapler", "staple", dmg]', "staple the ticket to the DMG"],
  ['["stapler", "validate", dmg]', "validate the stapled ticket"],
  ['"context:primary-signature"', "assess the DMG as Gatekeeper does"],
])
  check(notarizeDmg.includes(snippet), `notarize-dmg.mjs must ${reason}`)
const verifyDmg = read("scripts/desktop/verify-dmg.sh")
for (const [snippet, reason] of [
  ['codesign --verify --strict --verbose=2 "$dmg"', "verify the DMG signature"],
  ['xcrun stapler validate "$dmg"', "require a ticket stapled to the DMG"],
  [
    '--type open --context context:primary-signature "$dmg"',
    "assess the DMG with Gatekeeper",
  ],
  ["source=Notarized Developer ID", "require Gatekeeper's notarized verdict"],
  ["TeamIdentifier=$team", "require the expected signing team"],
  [
    'verify-signatures.sh" "$app" "$team"',
    "verify Ditto.app, Ditto Computer Use.app and sidecar signatures inside the DMG (DITTO-3255)",
  ],
])
  check(verifyDmg.includes(snippet), `verify-dmg.sh must ${reason}`)
const signMac = read("scripts/desktop/sign-mac.cjs")
for (const [snippet, reason] of [
  [
    'BROWSER_LAUNCHER_BUNDLE_ID = "ai.heyditto.browser"',
    "pin Ditto Browser.app bundle identifier (DITTO-3617)",
  ],
  [
    'BROWSER_LAUNCHER_APP_NAME = "Ditto Browser.app"',
    "sign, notarize and staple Ditto Browser.app alongside Ditto Computer Use.app (DITTO-3617)",
  ],
])
  check(signMac.includes(snippet), `sign-mac.cjs must ${reason}`)
const verifySignatures = read("scripts/desktop/verify-signatures.sh")
for (const [snippet, reason] of [
  ['--verify --deep --strict --verbose=2 "$app"', "deep-verify Ditto.app"],
  [
    '--verify --deep --strict --verbose=2 "$helper"',
    "deep-verify Ditto Computer Use.app",
  ],
  [
    'require_notarized "Ditto Computer Use.app" "$helper"',
    "require Gatekeeper + stapled ticket on Ditto Computer Use.app",
  ],
  [
    '--verify --deep --strict --verbose=2 "$browser_launcher"',
    "deep-verify Ditto Browser.app (DITTO-3617)",
  ],
  [
    'require_notarized "Ditto Browser.app" "$browser_launcher"',
    "require Gatekeeper + stapled ticket on Ditto Browser.app (DITTO-3617)",
  ],
  [
    "ai.heyditto.browser",
    "pin Ditto Browser.app bundle identifier (DITTO-3617)",
  ],
  ["NSScreenCaptureUsageDescription", "require Screen Recording usage copy"],
  ["NSAccessibilityUsageDescription", "require Accessibility usage copy"],
  ["ai.heyditto.computer-use", "pin helper bundle identifier"],
  ["ditto-computer-launcher", "verify computer-use launcher sidecar"],
])
  check(
    verifySignatures.includes(snippet),
    `verify-signatures.sh must ${reason}`
  )
const publish = read("scripts/desktop-publish-verified.sh")
check(
  publish.includes(
    'scripts/desktop/verify-dmg.sh" "$PWD/$dmg" "$version" "$TEAM_ID"'
  ),
  "the publisher must verify the downloadable DMG before publication (DITTO-2435)"
)
check(
  publish.includes('scripts/desktop/verify-signatures.sh" "$app" "$TEAM_ID"'),
  "the publisher must verify Ditto.app, helper and sidecar signatures before publication (DITTO-3255)"
)
check(
  (publish.match(/"\$dmg" SHA256SUMS\.txt/g) ?? []).length === 2,
  "the publisher must bind the DMG and checksums to GitHub's recorded bytes before and after rechecking"
)

check(
  assertAllowedDesktopWrappedURL("ditto-desktop://app") ===
    DEFAULT_DESKTOP_WRAPPED_URL &&
    assertAllowedDesktopWrappedURL("ditto-desktop://app/") ===
      DEFAULT_DESKTOP_WRAPPED_URL,
  "desktop-url-config.mjs must accept the canonical bundled origin with or without trailing slash"
)
for (const rejectedURL of [
  "https://assistant.heyditto.ai",
  "https://staging-app.heyditto.ai/",
  "ditto-desktop://evil/",
  "ditto-desktop://app:8080/",
  "ditto-desktop://app/chat",
  "ditto-desktop://app/?foo=bar",
]) {
  let threw = false
  try {
    assertAllowedDesktopWrappedURL(rejectedURL)
  } catch {
    threw = true
  }
  check(
    threw,
    `desktop-url-config.mjs must reject unsupported wrapped URL override: ${rejectedURL}`
  )
}

check(
  Array.isArray(builder.protocols) &&
    builder.protocols.some(
      (entry) =>
        Array.isArray(entry?.schemes) && entry.schemes.includes("ditto")
    ),
  "electron-builder.yml must declare top-level ditto:// protocol registration for Windows/Linux installers"
)
check(
  builder.win?.verifyUpdateCodeSignature === true &&
    builder.nsis?.oneClick === true &&
    builder.nsis?.perMachine === false,
  "electron-builder.yml must configure per-user one-click NSIS installer and verify update signatures on Windows"
)
check(
  stage.includes("WIN_AZURE_SIGNING_ENDPOINT") &&
    stage.includes("config.win.azureSignOptions") &&
    stage.includes("config.win.signtoolOptions") &&
    stage.includes("buildDesktopUpdateConfig"),
  "stage-desktop-package.mjs must support PFX/Azure Trusted Signing and emit publisherName into update-config.yml on Windows"
)
const winCiWorkflow = parse(read(".github/workflows/desktop-windows.yml"))
check(
  winCiWorkflow.permissions?.contents === "read" &&
    winCiWorkflow.jobs?.["windows-installer"]?.["runs-on"] === "windows-2025",
  "desktop-windows.yml must run on windows-2025 with read-only contents permission"
)
const winCiSteps = (winCiWorkflow.jobs?.["windows-installer"]?.steps ?? [])
  .map((step) => step.run ?? "")
  .join("\n")
for (const [snippet, reason] of [
  ["bun run desktop:dist", "build the Windows NSIS installer via desktop:dist"],
  ["bun run test:desktop-windows-smoke", "run packaged Windows smoke checks"],
  [
    "bun run test:desktop-install-smoke",
    "run Windows NSIS silent install/uninstall smoke",
  ],
]) {
  check(winCiSteps.includes(snippet), `desktop-windows.yml must ${reason}`)
}
const winReleaseJob = workflow.jobs?.["build-windows"]
check(
  winReleaseJob?.["runs-on"] === "windows-2025",
  "desktop-release.yml must provide a build-windows job on windows-2025"
)
const attachWinJob = workflow.jobs?.["attach-windows-release"]
const attachWinScript = (attachWinJob?.steps ?? [])
  .map((step) => step.run ?? "")
  .join("\n")
check(
  Boolean(attachWinJob) &&
    String(attachWinJob.if ?? "").includes("inputs.platform == 'windows'") &&
    String(attachWinJob.if ?? "").includes("inputs.platform == 'all'") &&
    attachWinScript.includes("--json isPrerelease") &&
    attachWinScript.includes('"$PLATFORM" = "windows"') &&
    steps.includes("--json isPrerelease"),
  "desktop-release.yml must guard channel mismatches on both macOS and Windows uploads and refuse creating Windows-only stable releases"
)
check(
  Array.isArray(workflow.jobs?.dispatch_publisher?.needs) &&
    workflow.jobs.dispatch_publisher.needs.includes("build") &&
    workflow.jobs.dispatch_publisher.needs.includes("attach-windows-release"),
  "desktop-release.yml must dispatch desktop-publish.yml after both build and attach-windows-release for all-platform stable runs"
)

if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`)
  process.exit(1)
}
console.log("Desktop release audit passed")
