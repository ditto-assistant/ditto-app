import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const files = {
  app: "src/App.tsx",
  billing: "src/components/modals/Settings/BillingTabContent.tsx",
  billingTest: "src/components/modals/Settings/BillingTabContent.test.tsx",
  builder: "electron-builder.yml",
  ci: ".github/workflows/ci.yml",
  devSmoke: "scripts/tests/desktop-dev-smoke.mjs",
  devConfig: "scripts/desktop-dev-config.ts",
  devConfigTest: "desktop/devConfig.test.ts",
  docs: "docs/desktop-electron.md",
  desktopURLConfig: "scripts/desktop-url-config.mjs",
  electronVite: "electron.vite.config.ts",
  fullApp: "src/FullApp.tsx",
  iconGenerator: "scripts/generate-desktop-icons.mjs",
  installSmoke: "scripts/tests/desktop-install-smoke.mjs",
  knip: "knip.json",
  logging: "desktop/logging.ts",
  loggingTest: "desktop/logging.test.ts",
  main: "desktop/main.ts",
  manifest: "scripts/desktop-artifact-manifest.mjs",
  menu: "desktop/menu.ts",
  menuTest: "desktop/menu.test.ts",
  metrics: "scripts/tests/desktop-metrics.mjs",
  metricsSummary: "scripts/desktop-metrics-summary.mjs",
  nativeBilling: "src/components/modals/Settings/NativeBillingLink.tsx",
  package: "package.json",
  preload: "desktop/preload.ts",
  qa: "docs/desktop-electron-qa.md",
  security: "desktop/security.ts",
  securityAudit: "scripts/tests/desktop-security-audit.mjs",
  securityTest: "desktop/security.test.ts",
  simulatorAuthProvider: "src/simulator/SimulatorAuthProvider.tsx",
  simulatorDesktopSmokeProbe: "src/simulator/desktopSmokeProbe.ts",
  simulatorControls: "src/simulator/simulatorControls.ts",
  simulatorFetch: "src/simulator/mockFetch.ts",
  simulatorFetchTest: "src/simulator/mockFetch.test.ts",
  smoke: "scripts/tests/desktop-smoke.mjs",
  updateBootstrap: "src/lib/updateBootstrap.ts",
  updateBootstrapTest: "src/lib/updateBootstrap.test.ts",
  urls: "src/lib/urls.ts",
  usage: "src/components/modals/Settings/UsageTabContent.tsx",
  usageTest: "src/components/modals/Settings/UsageTabContent.test.tsx",
  vite: "vite.config.ts",
  viteSimulator: "vite.config.simulator.ts",
  windowState: "desktop/windowState.ts",
  windowStateTest: "desktop/windowState.test.ts",
  workflow: ".github/workflows/desktop-artifacts.yml",
}

for (const path of Object.values(files)) {
  if (!existsSync(path)) {
    console.error(`Missing desktop release audit input: ${path}`)
    process.exit(1)
  }
}

const contents = Object.fromEntries(
  Object.entries(files).map(([key, path]) => [
    key,
    readFileSync(path, "utf8").replace(/\r\n/g, "\n"),
  ])
)
const knipConfig = JSON.parse(contents.knip)
const packageManifest = JSON.parse(contents.package)

function requireIncludes(fileKey, snippet, reason) {
  assert(
    contents[fileKey].includes(snippet),
    `${files[fileKey]} must include ${JSON.stringify(snippet)}: ${reason}`
  )
}

function requireMatches(fileKey, pattern, reason) {
  assert(
    pattern.test(contents[fileKey]),
    `${files[fileKey]} must match ${pattern}: ${reason}`
  )
}

function requireNotMatches(fileKey, pattern, reason) {
  assert(
    !pattern.test(contents[fileKey]),
    `${files[fileKey]} must not match ${pattern}: ${reason}`
  )
}

function requireNonEmptyFile(path, reason) {
  assert(existsSync(path), `${path} must exist: ${reason}`)
  assert(statSync(path).size > 0, `${path} must not be empty: ${reason}`)
}

function requireFileMagic(path, predicate, reason) {
  const buffer = readFileSync(path)
  assert(predicate(buffer), `${path} must be a valid ${reason}`)
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex")
}

function assertDesktopArtifactManifestGenerator() {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ditto-desktop-manifest-"))

  try {
    const dmgContent = Buffer.from("fake internal macOS artifact")
    const exeContent = Buffer.from("fake internal Windows artifact")
    const unpackedExecutableContent = Buffer.from("fake unpacked executable")
    mkdirSync(join(fixtureRoot, "nested"), { recursive: true })
    writeFileSync(join(fixtureRoot, "Ditto-test.dmg"), dmgContent)
    writeFileSync(join(fixtureRoot, "Ditto-test.exe"), exeContent)
    writeFileSync(
      join(fixtureRoot, "nested", "Ditto.exe"),
      unpackedExecutableContent
    )

    const result = spawnSync(
      process.execPath,
      ["scripts/desktop-artifact-manifest.mjs", "--root", fixtureRoot],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DESKTOP_MATRIX_LABEL: "macOS",
          DITTO_DESKTOP_GIT_DIRTY: "false",
          DITTO_DESKTOP_RELEASE_CHANNEL: "production",
          DITTO_DESKTOP_WRAPPED_URL: "https://assistant.heyditto.ai",
          GITHUB_SHA: "manifest-test-sha",
          RUNNER_OS: "macOS",
        },
      }
    )

    assert.equal(
      result.status,
      0,
      `desktop artifact manifest fixture run failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
    )

    const manifestPath = join(fixtureRoot, "artifact-manifest.json")
    const manifestTextPath = join(fixtureRoot, "artifact-manifest.txt")
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    const manifestText = readFileSync(manifestTextPath, "utf8")
    const files = new Map(manifest.files.map((file) => [file.path, file]))

    assert.equal(manifest.schemaVersion, 2)
    assert.equal(manifest.gitDirty, false)
    assert.equal(manifest.gitSha, "manifest-test-sha")
    assert.equal(manifest.runnerOs, "macOS")
    assert.equal(manifest.matrixLabel, "macOS")
    assert.equal(manifest.releaseChannel, "production")
    assert.equal(manifest.wrappedUrl, "https://assistant.heyditto.ai")
    assert.equal(manifest.buildTools.packageVersion, packageManifest.version)
    assert.equal(manifest.buildTools.nodeVersion, process.version)
    assert.match(manifest.buildTools.bunVersion, /^\d+\.\d+\.\d+/)
    assert.equal(
      manifest.buildTools.electronVersion,
      packageManifest.devDependencies.electron
    )
    assert.equal(
      manifest.buildTools.electronBuilderVersion,
      packageManifest.devDependencies["electron-builder"]
    )
    assert.equal(
      manifest.buildTools.electronViteVersion,
      packageManifest.devDependencies["electron-vite"]
    )
    assert.equal(manifest.files.length, 2)
    assert.equal(files.get("Ditto-test.dmg")?.bytes, dmgContent.length)
    assert.equal(files.get("Ditto-test.dmg")?.sha256, sha256(dmgContent))
    assert.equal(files.get("Ditto-test.exe")?.bytes, exeContent.length)
    assert.equal(files.get("Ditto-test.exe")?.sha256, sha256(exeContent))
    assert.ok(
      !manifest.files.some((file) => file.path.startsWith("artifact-manifest")),
      "desktop artifact manifest must not include its own output files"
    )
    assert.ok(
      !manifest.files.some((file) => file.path.includes("/")),
      "desktop artifact manifest must not include unpacked app internals"
    )
    assert.match(manifestText, /sha256 bytes path/)
    assert.match(manifestText, new RegExp(sha256(dmgContent)))
    assert.match(manifestText, /schema_version=2/)
    assert.match(manifestText, /git_dirty=false/)
    assert.match(manifestText, /release_channel=production/)
    assert.match(
      manifestText,
      new RegExp(`package_version=${packageManifest.version}`)
    )
    assert.match(manifestText, new RegExp(`node_version=${process.version}`))
    assert.match(manifestText, /bun_version=\d+\.\d+\.\d+/)
    assert.match(manifestText, /electron_version=42\.3\.0/)
    assert.match(manifestText, /electron_builder_version=26\.8\.1/)
    assert.match(manifestText, /electron_vite_version=5\.0\.0/)

    const channelResult = spawnSync(
      process.execPath,
      ["scripts/desktop-artifact-manifest.mjs", "--root", fixtureRoot],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DESKTOP_MATRIX_LABEL: "macOS",
          DITTO_DESKTOP_GIT_DIRTY: "false",
          DITTO_DESKTOP_RELEASE_CHANNEL: "staging",
          GITHUB_SHA: "manifest-test-sha",
          RUNNER_OS: "macOS",
        },
      }
    )

    assert.equal(
      channelResult.status,
      0,
      `desktop artifact manifest staging-channel fixture run failed\nstdout:\n${channelResult.stdout}\nstderr:\n${channelResult.stderr}`
    )

    const channelManifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    const channelManifestText = readFileSync(manifestTextPath, "utf8")
    assert.equal(channelManifest.releaseChannel, "staging")
    assert.equal(channelManifest.wrappedUrl, "https://staging-app.heyditto.ai")
    assert.match(channelManifestText, /release_channel=staging/)
    assert.match(
      channelManifestText,
      /wrapped_url=https:\/\/staging-app\.heyditto\.ai/
    )

    const uppercaseChannelResult = spawnSync(
      process.execPath,
      ["scripts/desktop-artifact-manifest.mjs", "--root", fixtureRoot],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DESKTOP_MATRIX_LABEL: "macOS",
          DITTO_DESKTOP_GIT_DIRTY: "false",
          DITTO_DESKTOP_RELEASE_CHANNEL: "STAGING",
          GITHUB_SHA: "manifest-test-sha",
          RUNNER_OS: "macOS",
        },
      }
    )

    assert.equal(
      uppercaseChannelResult.status,
      0,
      `desktop artifact manifest uppercase-channel fixture run failed\nstdout:\n${uppercaseChannelResult.stdout}\nstderr:\n${uppercaseChannelResult.stderr}`
    )

    const uppercaseChannelManifest = JSON.parse(
      readFileSync(manifestPath, "utf8")
    )
    const uppercaseChannelManifestText = readFileSync(manifestTextPath, "utf8")
    assert.equal(uppercaseChannelManifest.releaseChannel, "staging")
    assert.equal(
      uppercaseChannelManifest.wrappedUrl,
      "https://staging-app.heyditto.ai"
    )
    assert.match(uppercaseChannelManifestText, /release_channel=staging/)

    const runtimeOverrideResult = spawnSync(
      process.execPath,
      ["scripts/desktop-artifact-manifest.mjs", "--root", fixtureRoot],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DESKTOP_MATRIX_LABEL: "macOS",
          DITTO_DESKTOP_GIT_DIRTY: "false",
          DITTO_DESKTOP_RELEASE_CHANNEL: "production",
          DITTO_DESKTOP_URL: "http://127.0.0.1:3000",
          GITHUB_SHA: "manifest-test-sha",
          RUNNER_OS: "macOS",
        },
      }
    )

    assert.equal(
      runtimeOverrideResult.status,
      0,
      `desktop artifact manifest runtime-override fixture run failed\nstdout:\n${runtimeOverrideResult.stdout}\nstderr:\n${runtimeOverrideResult.stderr}`
    )

    const runtimeOverrideManifest = JSON.parse(
      readFileSync(manifestPath, "utf8")
    )
    const runtimeOverrideManifestText = readFileSync(manifestTextPath, "utf8")
    assert.equal(runtimeOverrideManifest.releaseChannel, "production")
    assert.equal(
      runtimeOverrideManifest.wrappedUrl,
      "https://assistant.heyditto.ai"
    )
    assert.match(
      runtimeOverrideManifestText,
      /wrapped_url=https:\/\/assistant\.heyditto\.ai/
    )
  } finally {
    rmSync(fixtureRoot, { force: true, recursive: true })
  }
}

assertDesktopArtifactManifestGenerator()

for (const label of ["macOS", "Windows", "Linux"]) {
  requireIncludes(
    "workflow",
    `label: ${label}`,
    `desktop artifacts workflow must build ${label}`
  )
  requireMatches(
    "qa",
    new RegExp(`\\| ${label}\\s+\\|`),
    `manual QA checklist must capture ${label} install/removal evidence`
  )
}

for (const artifact of [
  "ditto-desktop-macos",
  "ditto-desktop-windows",
  "ditto-desktop-linux",
]) {
  requireIncludes(
    "workflow",
    artifact,
    `desktop artifacts workflow must upload ${artifact}`
  )
}

for (const [path, predicate, reason] of [
  [
    "public/icons/desktop/icon.icns",
    (buffer) => buffer.subarray(0, 4).toString("ascii") === "icns",
    "macOS ICNS desktop icon",
  ],
  [
    "public/icons/desktop/icon.ico",
    (buffer) =>
      buffer.length >= 6 &&
      buffer.readUInt16LE(0) === 0 &&
      buffer.readUInt16LE(2) === 1 &&
      buffer.readUInt16LE(4) > 0,
    "Windows ICO desktop icon",
  ],
  [
    "public/icons/desktop/icon.png",
    (buffer) =>
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "PNG runtime/Linux desktop icon",
  ],
]) {
  requireNonEmptyFile(path, reason)
  requireFileMagic(path, predicate, reason)
}

for (const [snippet, reason] of [
  [
    "public/icons/square/ditto-icon-square.png",
    "use the checked-in square Ditto icon as the desktop icon source",
  ],
  [
    "public/icons/desktop",
    "write generated desktop icons to the packaged path",
  ],
  ['join(desktopIconsDir, "icon.icns")', "generate the macOS ICNS icon"],
  ['join(desktopIconsDir, "icon.ico")', "generate the Windows ICO icon"],
  ['join(desktopIconsDir, "icon.png")', "generate the runtime/Linux PNG icon"],
  ["ffmpeg", "generate resized icon PNGs deterministically"],
]) {
  requireIncludes(
    "iconGenerator",
    snippet,
    `desktop icon generator must ${reason}`
  )
}

for (const [snippet, reason] of [
  ["appId: ai.omniaura.ditto.desktop", "stable desktop app id"],
  ["productName: Ditto", "user-facing app name"],
  ["executableName: Ditto", "stable packaged executable name"],
  [
    "artifactName: ${productName}-${version}-${os}-${arch}.${ext}",
    "predictable uploaded artifact names",
  ],
  ["asar: true", "desktop app should package source in an ASAR archive"],
  [
    "identity: null",
    "macOS signing must remain explicitly disabled for the unsigned internal build",
  ],
  [
    "NSMicrophoneUsageDescription",
    "macOS microphone permission purpose string for live mode",
  ],
  ["icon: public/icons/desktop/icon.icns", "macOS icon"],
  ["icon: public/icons/desktop/icon.ico", "Windows icon"],
  ["icon: public/icons/desktop/icon.png", "Linux icon"],
  [
    "maintainer: Ditto Assistant <support@heyditto.ai>",
    "Linux deb maintainer email",
  ],
  ["- dist-electron/**", "built Electron main/preload output"],
  ["- public/icons/**", "desktop icon assets"],
  ["- package.json", "minimal Electron package metadata"],
  ["target: dmg", "macOS DMG target"],
  ["target: zip", "macOS ZIP target"],
  ["target: nsis", "Windows NSIS installer target"],
  ["AppImage", "Linux AppImage target"],
  ["deb", "Linux deb target"],
]) {
  requireIncludes(
    "builder",
    snippet,
    `electron-builder config must set ${reason}`
  )
}

requireNotMatches(
  "builder",
  /^\s*-\s*build(?:\/|\*\*)/m,
  "hosted-wrapper desktop artifacts must not bundle the local web build"
)
requireNotMatches(
  "builder",
  /^\s*-\s*(?:dist|renderer)(?:\/|\*\*)/m,
  "hosted-wrapper desktop artifacts must not bundle a local renderer directory"
)
requireNotMatches(
  "builder",
  /^\s*publish\s*:/m,
  "unsigned internal desktop artifacts must not configure a publish/update feed yet"
)
requireNotMatches(
  "main",
  /\bautoUpdater\b|electron-updater/,
  "unsigned internal desktop shell must not enable updater APIs before signing and update feed work"
)

for (const [snippet, reason] of [
  [
    'app.setAppUserModelId("ai.omniaura.ditto.desktop")',
    "set the same runtime app id as electron-builder",
  ],
  ['app.setName("Ditto")', "set the runtime app name"],
  ['title: "Ditto"', "set the main window title"],
  [
    "mainWindow.loadURL(desktopAppURL.toString())",
    "load the resolved hosted app URL instead of a local renderer file",
  ],
  [
    "public/icons/desktop/icon.png",
    "use the generated desktop icon for the runtime BrowserWindow icon",
  ],
]) {
  requireIncludes("main", snippet, `desktop main process must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "devConfig",
    'DEFAULT_DESKTOP_DEV_URL = "http://localhost:3000"',
    "default desktop dev launches to the local Vite app",
  ],
  [
    "devConfig",
    "DITTO_DESKTOP_URL",
    "allow hosted wrapper overrides during desktop dev",
  ],
  [
    "devConfig",
    "DITTO_DESKTOP_START_VITE",
    "allow callers to disable managed Vite startup",
  ],
  [
    "devConfig",
    "DITTO_DESKTOP_DEV_ARGS",
    "support pass-through electron-vite dev arguments",
  ],
  [
    "devConfigTest",
    "does not manage Vite when an explicit wrapped URL is provided",
    "cover hosted wrapper dev mode",
  ],
  [
    "devConfigTest",
    "passes through explicit electron-vite dev arguments",
    "cover dev argument forwarding",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "menu",
    'export type DesktopCommand = "new-chat" | "settings"',
    "keep the renderer command surface narrow",
  ],
  ["menu", 'accelerator: "CmdOrCtrl+N"', "wire the New Chat shortcut"],
  ["menu", 'accelerator: "CmdOrCtrl+,"', "wire the Settings shortcut"],
  [
    "menu",
    "toggleDevTools",
    "keep development-only reload and devtools roles explicit",
  ],
  ["menu", "onOpenDocs", "route Help menu docs through the allowlisted opener"],
  [
    "menuTest",
    "keeps reload and devtools out of packaged app menus",
    "cover packaged menu hardening",
  ],
  [
    "menuTest",
    "uses platform-appropriate macOS app and window menu roles",
    "cover macOS menu behavior",
  ],
  ["menuTest", "Ditto Docs", "cover the Help menu docs affordance"],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "logging",
    "sanitizeDesktopLogValue",
    "sanitize desktop log messages before writing them",
  ],
  [
    "logging",
    "SECRET_ASSIGNMENT_PATTERN",
    "redact common token and secret assignments",
  ],
  [
    "logging",
    "SECRET_HEADER_PATTERN",
    "redact common credential-bearing headers",
  ],
  [
    "logging",
    "formatDesktopLogDetail",
    "format thrown and unknown values through the sanitizer",
  ],
  [
    "loggingTest",
    "redacts query strings and fragments from URLs",
    "cover OAuth and provider URL redaction",
  ],
  [
    "loggingTest",
    "redacts common secret assignments outside URLs",
    "cover token assignment redaction",
  ],
  [
    "loggingTest",
    "redacts common secret headers outside URLs",
    "cover credential header redaction",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "windowState",
    "DEFAULT_WINDOW_STATE",
    "define a stable default window size",
  ],
  [
    "windowState",
    "MIN_WINDOW_STATE",
    "reject persisted bounds below the BrowserWindow minimum",
  ],
  [
    "windowState",
    "normalizePersistedWindowState",
    "validate persisted window state before use",
  ],
  [
    "windowState",
    "readPersistedWindowState",
    "parse stored window state safely",
  ],
  [
    "windowState",
    "shouldPersistWindowState",
    "avoid persisting destroyed, minimized, or fullscreen bounds",
  ],
  [
    "windowStateTest",
    "rejects corrupt, incomplete, and too-small persisted bounds",
    "cover unsafe persisted state handling",
  ],
  [
    "windowStateTest",
    "skips writes for destroyed, minimized, and fullscreen windows",
    "cover persistence guards",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

requireNotMatches(
  "main",
  /\bloadFile\s*\(/,
  "hosted-wrapper desktop app must not load a packaged local renderer file"
)
requireIncludes(
  "security",
  'const DEFAULT_HOSTED_APP_URL = "https://assistant.heyditto.ai"',
  "packaged desktop app must default to the hosted Ditto app"
)
requireIncludes(
  "security",
  "isPackaged ? DEFAULT_HOSTED_APP_URL : DEVELOPMENT_APP_URL",
  "packaged and development desktop URLs must stay explicit"
)
for (const [fileKey, snippet, reason] of [
  [
    "security",
    "RELEASE_CHANNEL_APP_URLS",
    "define named packaged release-channel URL mapping",
  ],
  [
    "security",
    'staging: "https://staging-app.heyditto.ai"',
    "map the staging desktop channel to the staging hosted app",
  ],
  [
    "security",
    'dev: "https://ditto-app-dev.web.app"',
    "map the dev desktop channel to the dev hosted app",
  ],
  [
    "security",
    "resolveReleaseChannelAppURL",
    "resolve release-channel fallback URLs below explicit URL overrides",
  ],
  [
    "security",
    "trim().toLowerCase()",
    "normalize release-channel whitespace and casing like the workflow resolver",
  ],
  [
    "securityTest",
    "uses the release channel when the runtime desktop URL is empty",
    "cover GitHub Actions builds that set an empty explicit wrapped URL output",
  ],
  [
    "main",
    "DITTO_DESKTOP_RELEASE_CHANNEL",
    "read the explicit desktop release-channel environment variable",
  ],
  [
    "main",
    "DITTO_DESKTOP_CHANNEL",
    "read the shorter desktop channel environment variable",
  ],
  [
    "electronVite",
    "__DITTO_DESKTOP_RELEASE_CHANNEL__",
    "embed build-time desktop release-channel selection in the main bundle",
  ],
  [
    "docs",
    "DITTO_DESKTOP_RELEASE_CHANNEL",
    "document named desktop release channels",
  ],
  [
    "docs",
    "production`, `staging`, or `dev`",
    "document supported desktop release-channel names",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}
requireNotMatches(
  "security",
  /\bdevelopment:\s*["']/,
  "desktop release-channel mapping must not include undocumented aliases outside production/staging/dev"
)

for (const [snippet, reason] of [
  [
    "installDesktopCommandHandler",
    "mount the renderer-side desktop command bridge",
  ],
  [
    "<DesktopCommandController />",
    "install the desktop command bridge inside the hosted renderer tree",
  ],
  [
    "const { setActiveThreadId } = useThreads()",
    "allow the New Chat desktop command to clear the active thread",
  ],
  ["onMount(() =>", "subscribe to desktop command events after mount"],
  ["onCleanup(() =>", "unsubscribe from desktop command events on cleanup"],
]) {
  requireIncludes(
    "fullApp",
    snippet,
    `FullApp desktop integration must ${reason}`
  )
}

for (const [fileKey, snippet, reason] of [
  [
    "billing",
    "openURLForCurrentPlatform",
    "route web and desktop Stripe checkout/portal URLs through the platform-aware helper",
  ],
  [
    "billing",
    "<Show when={!isNativePlatform()} fallback={<NativeBillingLink />}>",
    "preserve the native mobile external browser handoff",
  ],
  [
    "billingTest",
    "preserves the native browser handoff instead of rendering checkout UI",
    "cover the native billing handoff",
  ],
  [
    "billingTest",
    "opens checkout sessions through the current platform URL helper",
    "cover desktop/web checkout handoff",
  ],
  [
    "billingTest",
    "opens portal sessions through the current platform URL helper",
    "cover desktop/web portal handoff",
  ],
  [
    "nativeBilling",
    "DITTO_WEB_USAGE_URL",
    "send native mobile users to the external web usage page",
  ],
  [
    "urls",
    "DITTO_WEB_USAGE_URL",
    "define the external web usage URL used by native billing",
  ],
  [
    "urls",
    "https://assistant.heyditto.ai/login?redirect=",
    "send native billing handoff to the hosted web app login flow",
  ],
  [
    "urls",
    "openTab%3Dusage",
    "deep-link native billing handoff to the Usage settings tab",
  ],
  [
    "nativeBilling",
    'target="_blank"',
    "open native mobile billing handoff outside the app webview",
  ],
  [
    "nativeBilling",
    'rel="noopener noreferrer"',
    "isolate the native mobile external browser handoff",
  ],
  [
    "usage",
    "<Show when={isNativePlatform()} fallback={<BillingTabContent embedded />}>",
    "keep checkout out of native Usage settings",
  ],
  [
    "usageTest",
    "keeps web checkout available outside Capacitor builds",
    "cover the web/desktop Usage billing path",
  ],
  [
    "usageTest",
    "replaces billing checkout with a browser handoff in native builds",
    "cover the native Usage billing handoff",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "app",
    "bootstrapUpdateService()",
    "bootstrap the update service through the desktop-aware helper",
  ],
  [
    "app",
    "isOutdated() && !isDesktopApp()",
    "suppress lazy-load update prompts in the desktop shell",
  ],
  [
    "app",
    "if (isDesktopApp()) return null",
    "suppress the normal update notification UI in the desktop shell",
  ],
  [
    "app",
    'import("./simulator/desktopSmokeProbe")',
    "load the simulator desktop smoke probe from the app shell",
  ],
  [
    "app",
    "installDesktopSmokeProbe()",
    "install the simulator desktop smoke probe after platform classes are applied",
  ],
  [
    "updateBootstrap",
    'return typeof window !== "undefined" && !isDesktopAppFn()',
    "skip update-service bootstrap when the hosted app runs inside Electron",
  ],
  [
    "updateBootstrap",
    "if (!shouldBootstrapUpdateService({ isDesktopAppFn })) return",
    "stop before touching service workers in desktop mode",
  ],
  [
    "updateBootstrap",
    "navigator.serviceWorker.getRegistrations()",
    "keep service-worker cleanup isolated to non-desktop dev builds",
  ],
  [
    "updateBootstrapTest",
    "does not initialize the PWA update service in the desktop shell",
    "cover the desktop update-service skip",
  ],
  [
    "updateBootstrapTest",
    "does not touch service workers in desktop development builds",
    "cover the desktop service-worker isolation path",
  ],
  [
    "vite",
    'const isDesktop = process.env.VITE_DESKTOP === "true"',
    "define an explicit desktop renderer build flag",
  ],
  [
    "vite",
    "const shouldDisablePWA = isSimulator || isDesktop",
    "disable the PWA plugin for desktop renderer builds",
  ],
  [
    "vite",
    "VitePWA({",
    "keep the web PWA plugin path explicit for non-desktop builds",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const pathFilter of [
  ".github/workflows/ci.yml",
  ".github/workflows/desktop-artifacts.yml",
  "desktop/**",
  "docs/desktop-electron*.md",
  "electron-builder.yml",
  "electron.vite.config.ts",
  "package.json",
  "bun.lock",
  "knip.json",
  "public/icons/**",
  "scripts/desktop-dev-config.ts",
  "scripts/desktop-dev.ts",
  "scripts/desktop-artifact-manifest.mjs",
  "scripts/desktop-metrics-summary.mjs",
  "scripts/desktop-url-config.mjs",
  "scripts/generate-desktop-icons.mjs",
  "scripts/tests/desktop-dev-smoke.mjs",
  "scripts/tests/desktop-install-smoke.mjs",
  "scripts/tests/desktop-metrics.mjs",
  "scripts/tests/desktop-release-audit.mjs",
  "scripts/tests/desktop-security-audit.mjs",
  "scripts/tests/desktop-smoke.mjs",
  "src/App.tsx",
  "src/FullApp.tsx",
  "src/api/LLM.ts",
  "src/api/LLM.test.ts",
  "src/components/modals/Settings/BillingTabContent.tsx",
  "src/components/modals/Settings/BillingTabContent.test.tsx",
  "src/components/modals/Settings/NativeBillingLink.tsx",
  "src/components/modals/Settings/UsageTabContent.tsx",
  "src/components/modals/Settings/UsageTabContent.test.tsx",
  "src/lib/desktopCommands.ts",
  "src/lib/desktopCommands.test.ts",
  "src/lib/desktop.ts",
  "src/lib/desktop.test.ts",
  "src/lib/fetch.ts",
  "src/lib/fetch.test.ts",
  "src/lib/platform.ts",
  "src/lib/platform.test.ts",
  "src/lib/urls.ts",
  "src/simulator/**",
  "src/simulator/desktopSmokeProbe.ts",
  "src/simulator/simulatorControls.ts",
  "src/simulator/mockFetch.ts",
  "src/simulator/mockFetch.test.ts",
  "src/simulator/mockFetchDittoAPI.ts",
  "src/simulator/mockFetchDittoAPI.test.ts",
  "src/lib/updateBootstrap.ts",
  "src/lib/updateBootstrap.test.ts",
  "src/types/desktop.d.ts",
  "tsconfig.desktop.json",
  "vite.config.ts",
  "vite.config.simulator.ts",
]) {
  requireIncludes(
    "workflow",
    `- "${pathFilter}"`,
    `desktop artifacts workflow must run when ${pathFilter} changes`
  )
}

for (const [snippet, reason] of [
  [
    "spawnSync(process.execPath",
    "run Node parser checks from the security audit",
  ],
  ['["--check", path]', "parse generated Electron bundles before packaging"],
  [
    'builtMain: "dist-electron/main/main.js"',
    "cover the generated Electron main bundle",
  ],
  [
    'builtPreload: "dist-electron/preload/preload.cjs"',
    "cover the generated Electron preload bundle",
  ],
  [
    "must parse as generated JavaScript before packaging",
    "fail clearly when generated Electron output has syntax errors",
  ],
]) {
  requireIncludes(
    "securityAudit",
    snippet,
    `desktop security audit must ${reason}`
  )
}

assert.ok(Array.isArray(knipConfig.entry), "knip.json must define entrypoints")
for (const entry of [
  "desktop/main.ts",
  "desktop/preload.ts",
  "electron.vite.config.ts",
]) {
  assert.ok(
    knipConfig.entry.includes(entry),
    `knip.json must include ${entry} as a desktop entrypoint`
  )
}
assert.ok(
  Array.isArray(knipConfig.project) &&
    knipConfig.project.includes("desktop/**/*.ts"),
  "knip.json must include desktop TypeScript helpers in project analysis"
)
requireIncludes(
  "ci",
  "knip\\.json",
  "main CI change detector must run when Knip config changes"
)
for (const [snippet, reason] of [
  ["desktop/", "desktop source changes"],
  ["public/", "desktop icon asset changes"],
  ["scripts/", "desktop script changes"],
  ["tsconfig[^/]*\\.json", "desktop TypeScript config changes"],
  ["electron-builder\\.yml", "electron-builder config changes"],
  ["electron\\.vite\\.config", "electron-vite config changes"],
  [
    "\\.github/workflows/(ci|desktop-artifacts)\\.yml",
    "CI and desktop artifact workflow changes",
  ],
]) {
  requireIncludes(
    "ci",
    snippet,
    `main CI change detector must run when ${reason} change`
  )
}
requireIncludes(
  "ci",
  "./scripts/run-tool.ts knip",
  "main CI workflow must run the repo Knip gate"
)

const documentedCommands = [
  "bun install",
  "bun run build",
  "bun run cap:build",
  "bun run desktop:dev",
  "bun run desktop:install-electron",
  "bun run desktop:build",
  "bun run desktop:typecheck",
  "bun run test:desktop-dev-smoke",
  "bun run test:desktop-install-smoke",
  "bun run test:desktop-security",
  "bun run test:desktop-release",
  "bun run test:desktop-smoke",
  "bun run test:desktop-simulator-smoke",
  "bun run desktop:pack",
  "bun run desktop:dist",
  "bun run desktop:metrics",
  "bun run desktop:metrics-summary",
  "bun run desktop:artifact-manifest",
  "bun run generate:desktop-icons",
]

for (const command of documentedCommands) {
  requireIncludes("docs", command, `desktop docs must list ${command}`)
}

const workflowCommands = [
  "bun run build",
  "bun run cap:build",
  "bun run desktop:install-electron",
  "bun run desktop:typecheck",
  "bun run test:desktop-dev-smoke",
  "bun run test:desktop-install-smoke",
  "bun run test:desktop-security",
  "bun run test:desktop-release",
  "bun run test:desktop-smoke",
  "bun run test:desktop-simulator-smoke",
  "bun run desktop:metrics",
  "bun run desktop:metrics-summary",
  "bun run desktop:artifact-manifest",
  "bun run desktop:dist",
]

for (const command of workflowCommands) {
  requireIncludes(
    "workflow",
    command,
    `desktop artifacts workflow must run ${command}`
  )
}

requireIncludes(
  "workflow",
  "Verify shared web and Capacitor builds",
  "desktop artifacts workflow must protect shared web/mobile build paths"
)
requireIncludes(
  "workflow",
  `- name: Resolve desktop wrapped URL
        id: desktop-url
        shell: bash`,
  "desktop wrapped URL workflow step must use Bash on Windows for multiline arguments"
)
requireIncludes(
  "workflow",
  "concurrency:",
  "desktop artifacts workflow must cancel superseded runs for the same ref"
)
requireIncludes(
  "workflow",
  "cancel-in-progress: true",
  "desktop artifacts workflow must avoid stale internal artifact evidence"
)
requireIncludes(
  "workflow",
  "timeout-minutes: 90",
  "desktop artifacts workflow must bound long-running platform jobs"
)
requireIncludes(
  "ci",
  "Run desktop typecheck (tsgo)",
  "main CI workflow must typecheck the desktop shell"
)
requireIncludes(
  "ci",
  "bun run desktop:typecheck",
  "main CI workflow must run desktop:typecheck"
)
requireIncludes(
  "workflow",
  "matrix.label == 'macOS'",
  "shared web/mobile build preflight should run once on macOS where Capacitor iOS sync is available"
)
requireIncludes(
  "workflow",
  "Smoke desktop dev command",
  "desktop artifacts workflow must verify the desktop dev launcher"
)
requireIncludes(
  "workflow",
  "Smoke desktop simulator app",
  "desktop artifacts workflow must verify a mocked authenticated Ditto renderer flow"
)
requireIncludes(
  "workflow",
  '- "src/simulator/**"',
  "desktop artifacts workflow must rerun when simulator app files change"
)
requireIncludes(
  "workflow",
  '- "src/simulator/desktopSmokeProbe.ts"',
  "desktop artifacts workflow must rerun when simulator desktop smoke probe changes"
)
requireIncludes(
  "workflow",
  '- "src/simulator/simulatorControls.ts"',
  "desktop artifacts workflow must rerun when simulator desktop smoke controls change"
)
requireIncludes(
  "workflow",
  '- "vite.config.simulator.ts"',
  "desktop artifacts workflow must rerun when simulator build config changes"
)
requireIncludes(
  "workflow",
  "Smoke desktop install artifact",
  "desktop artifacts workflow must verify install artifacts on every runner"
)
requireIncludes(
  "workflow",
  "Record desktop metrics",
  "desktop artifacts workflow must record runtime metrics for the Electron comparison"
)
requireIncludes(
  "workflow",
  "bun run desktop:metrics",
  "desktop artifacts workflow must run desktop:metrics"
)
requireIncludes(
  "workflow",
  "release/desktop/metrics.json",
  "desktop artifacts workflow must upload the metrics JSON with artifacts"
)
requireIncludes(
  "workflow",
  "Append desktop metrics summary",
  "desktop artifacts workflow must append runtime metrics to the job summary"
)
requireIncludes(
  "workflow",
  'bun run desktop:metrics-summary >> "$GITHUB_STEP_SUMMARY"',
  "desktop artifacts workflow must publish a compact metrics summary"
)
requireIncludes(
  "workflow",
  "Record desktop artifact manifest",
  "desktop artifacts workflow must record generated artifact names and checksums"
)
requireIncludes(
  "workflow",
  "release/desktop/artifact-manifest.txt",
  "desktop artifacts workflow must upload the text artifact manifest"
)
requireIncludes(
  "workflow",
  "release/desktop/artifact-manifest.json",
  "desktop artifacts workflow must upload the JSON artifact manifest"
)
requireIncludes(
  "workflow",
  "Append desktop artifact summary",
  "desktop artifacts workflow must append manifest evidence to the job summary"
)
for (const manifestSnippet of [
  "bun run desktop:artifact-manifest",
  "DESKTOP_MATRIX_LABEL: ${{ matrix.label }}",
  "DITTO_DESKTOP_RELEASE_CHANNEL: ${{ steps.desktop-url.outputs.release_channel }}",
  "DITTO_DESKTOP_WRAPPED_URL: ${{ steps.desktop-url.outputs.wrapped_url }}",
  "test -s release/desktop/artifact-manifest.txt",
  "test -s release/desktop/artifact-manifest.json",
  'echo "### Desktop artifact manifest (${{ matrix.label }})"',
  "cat release/desktop/artifact-manifest.txt",
  '>> "$GITHUB_STEP_SUMMARY"',
]) {
  requireIncludes(
    "workflow",
    manifestSnippet,
    `desktop artifacts workflow manifest must include ${manifestSnippet}`
  )
}
requireIncludes(
  "workflow",
  "bun run test:desktop-install-smoke",
  "desktop artifacts workflow must run the install smoke"
)
requireIncludes(
  "workflow",
  'DITTO_DESKTOP_EXTRA_ARGS="--no-sandbox"',
  "Linux install smoke must pass Electron no-sandbox args under xvfb"
)
requireIncludes(
  "docs",
  "DITTO_DESKTOP_DEV_ARGS",
  "desktop docs must document pass-through electron-vite dev arguments"
)
for (const [snippet, reason] of [
  ["hdiutil", "mount macOS DMG artifacts"],
  ["Ditto.app", "verify macOS app bundles"],
  ["/S", "run Windows NSIS installer and uninstaller silently"],
  ["/D=", "install Windows NSIS artifacts into an isolated temp directory"],
  ["Uninstall Ditto.exe", "verify Windows removal path"],
  [
    "removePathWithRetries",
    "retry temporary install cleanup while platform file handles settle",
  ],
  [
    'removePathWithRetries(installDir, "Temporary Windows install removed")',
    "remove the Windows install directory before final temp-root cleanup",
  ],
  [
    '"EBUSY"',
    "treat Windows file-handle cleanup races as retriable install smoke cleanup",
  ],
  ["dpkg-deb", "extract Linux deb artifacts"],
  ["AppImage", "verify Linux AppImage artifacts"],
]) {
  requireIncludes(
    "installSmoke",
    snippet,
    `desktop install smoke must ${reason}`
  )
}

for (const [snippet, reason] of [
  [
    "release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto",
    "collect macOS arm64 metrics from the packaged app",
  ],
  [
    "release/desktop/mac/Ditto.app/Contents/MacOS/Ditto",
    "collect macOS x64 metrics from the packaged app",
  ],
  [
    "release/desktop/win-unpacked/Ditto.exe",
    "collect Windows metrics from the packaged app",
  ],
  [
    "release/desktop/linux-unpacked/Ditto",
    "collect Linux metrics from the packaged app",
  ],
  [
    "DITTO_DESKTOP_METRICS_PATH",
    "allow CI and local runs to control the metrics output path",
  ],
  [
    "release/desktop/metrics.json",
    "write the default metrics output next to desktop artifacts",
  ],
  [
    'spawnSync("node", ["scripts/tests/desktop-smoke.mjs"]',
    "reuse the launch smoke harness for metrics collection",
  ],
  [
    'env.DITTO_DESKTOP_EXTRA_ARGS = "--no-sandbox"',
    "set the Linux Electron no-sandbox flag when metrics run headlessly",
  ],
]) {
  requireIncludes("metrics", snippet, `desktop metrics script must ${reason}`)
}

for (const [snippet, reason] of [
  [
    "buildDesktopMetricsSummary",
    "format desktop runtime metrics for the GitHub Actions job summary",
  ],
  ["DESKTOP_MATRIX_LABEL", "label metrics by desktop artifact matrix target"],
  ["formatBytes", "render size and RSS values in reviewable units"],
  ["App size", "include packaged app size in the summary"],
  ["Cold start", "include launch timing in the summary"],
  ["Process count", "include Electron process count in the summary"],
  ["RSS", "include runtime memory usage in the summary"],
]) {
  requireIncludes(
    "metricsSummary",
    snippet,
    `desktop metrics summary script must ${reason}`
  )
}

for (const [snippet, reason] of [
  [
    "DESKTOP_ARTIFACT_MANIFEST_SCHEMA_VERSION",
    "name the artifact manifest schema version",
  ],
  [
    "schemaVersion: DESKTOP_ARTIFACT_MANIFEST_SCHEMA_VERSION",
    "write the named schema version into JSON manifests",
  ],
  ['createHash("sha256")', "hash each generated desktop artifact"],
  [
    "isManifestedDesktopArtifact",
    "keep the text summary focused on distributable top-level files",
  ],
  [
    '!relativePath.includes("/")',
    "exclude unpacked app internals from the uploaded manifest summary",
  ],
  [
    "artifact-manifest.json",
    "write a machine-readable manifest next to desktop artifacts",
  ],
  [
    "artifact-manifest.txt",
    "write a compact text manifest for manual QA evidence",
  ],
  [
    "DESKTOP_MATRIX_LABEL",
    "record the desktop artifact matrix label in CI manifests",
  ],
  ["RUNNER_OS", "record the GitHub Actions runner OS in CI manifests"],
  ["GITHUB_SHA", "record the exact commit SHA in CI manifests"],
  ["readGit", "fall back to local git metadata outside GitHub Actions"],
  [
    "resolveGitDirty",
    "mark local manifests when they were generated from a dirty worktree",
  ],
  [
    "resolveBuildToolVersions",
    "record the build toolchain that produced each desktop artifact",
  ],
  [
    'readCommandOutput("bun", ["--version"])',
    "record the Bun version from the artifact runner",
  ],
  ["nodeVersion: process.version", "record the Node version from the runner"],
  [
    "resolvePackageDependencyVersion",
    "record Electron package versions from package.json",
  ],
  [
    "buildDesktopURLConfig",
    "resolve wrapped URL metadata through the shared desktop URL helper",
  ],
  [
    "DEFAULT_DESKTOP_RELEASE_CHANNEL",
    "default local manifests to the production release channel",
  ],
  ["git_dirty=", "write dirty-worktree state to the text manifest"],
  [
    "DITTO_DESKTOP_RELEASE_CHANNEL",
    "record the desktop release channel embedded into the desktop artifact",
  ],
  ["release_channel=", "write release-channel state to the text manifest"],
  [
    "DITTO_DESKTOP_WRAPPED_URL",
    "record the hosted URL embedded into the desktop artifact",
  ],
  ["package_version=", "write app package version to the text manifest"],
  ["node_version=", "write Node version to the text manifest"],
  ["bun_version=", "write Bun version to the text manifest"],
  ["electron_version=", "write Electron version to the text manifest"],
  [
    "electron_builder_version=",
    "write electron-builder version to the text manifest",
  ],
  [
    "electron_vite_version=",
    "write electron-vite version to the text manifest",
  ],
  ["bytes", "record generated artifact sizes"],
  ["sha256", "record generated artifact checksums"],
]) {
  requireIncludes(
    "manifest",
    snippet,
    `desktop artifact manifest script must ${reason}`
  )
}

requireNotMatches(
  "manifest",
  /\bDITTO_DESKTOP_URL\b/,
  "artifact manifest metadata must ignore runtime desktop URL smoke overrides"
)

for (const [snippet, reason] of [
  [
    "DEFAULT_DESKTOP_RELEASE_CHANNEL",
    "define the default production desktop release channel",
  ],
  [
    "DEFAULT_DESKTOP_WRAPPED_URL",
    "define the default hosted app URL for unsigned desktop artifacts",
  ],
  [
    "DESKTOP_RELEASE_CHANNEL_URLS",
    "define named desktop release-channel URL mapping for workflow and manifest metadata",
  ],
  [
    'staging: "https://staging-app.heyditto.ai"',
    "map the staging desktop channel to the staging hosted app",
  ],
  [
    'dev: "https://ditto-app-dev.web.app"',
    "map the dev desktop channel to the dev hosted app",
  ],
  ["TRUSTED_DESKTOP_APP_HOSTS", "define trusted hosted app override domains"],
  [
    "assertAllowedDesktopWrappedURL",
    "validate explicit hosted URL overrides before packaging",
  ],
  [
    "buildDesktopURLConfig",
    "resolve the explicit URL, release channel, and wrapped URL consistently",
  ],
  [
    "toLowerCase()",
    "normalize release-channel casing consistently with the runtime desktop resolver",
  ],
  [
    "writeGitHubOutputs",
    "write workflow outputs from the shared desktop URL resolver",
  ],
  [
    "Unsupported desktop wrapped URL override",
    "fail fast on unsupported manual wrapped URL overrides",
  ],
  ["explicit_wrapped_url=", "write the explicit URL override workflow output"],
  ["release_channel=", "write the release-channel workflow output"],
  ["wrapped_url=", "write the resolved wrapped URL workflow output"],
]) {
  requireIncludes(
    "desktopURLConfig",
    snippet,
    `desktop URL config script must ${reason}`
  )
}

for (const [snippet, reason] of [
  ["appRootBytes", "record packaged app size"],
  ["coldStartMs", "record cold start time"],
  ["processCount", "record Electron process count"],
  ["rssBytes", "record runtime RSS"],
  ["timestamp", "record when the metrics sample was collected"],
  ["writeMetrics(metrics)", "write the metrics sample to JSON"],
]) {
  requireIncludes("smoke", snippet, `desktop smoke metrics must ${reason}`)
}

for (const [snippet, reason] of [
  [
    "DITTO_DESKTOP_SMOKE_TIMEOUT_MS",
    "allow local and CI smoke runs to override the watchdog timeout",
  ],
  [
    "Desktop smoke timed out after",
    "fail with a clear message when Electron or Playwright hangs",
  ],
  [
    'electronProcess?.kill("SIGKILL")',
    "force-stop Electron when the smoke watchdog fires",
  ],
  [
    "clearTimeout(smokeWatchdog)",
    "clear the watchdog after smoke cleanup finishes",
  ],
]) {
  requireIncludes("smoke", snippet, `desktop smoke harness must ${reason}`)
}

for (const [snippet, reason] of [
  [
    "DITTO_DESKTOP_SMOKE_TIMEOUT_MS",
    "allow local and CI dev smoke runs to override the watchdog timeout",
  ],
  [
    "Desktop dev smoke timed out after",
    "fail with a clear message when the dev Electron launch hangs",
  ],
  [
    'signalProcessTree(desktopDevProcess, "SIGKILL")',
    "force-stop the dev Electron process tree when the smoke watchdog fires",
  ],
  [
    "clearTimeout(smokeWatchdog)",
    "clear the watchdog after dev smoke cleanup finishes",
  ],
]) {
  requireIncludes(
    "devSmoke",
    snippet,
    `desktop dev smoke harness must ${reason}`
  )
}

for (const [fileKey, snippet, reason] of [
  [
    "vite",
    "src/simulator/SimulatorAuthProvider.tsx",
    "alias simulator auth for the desktop simulator smoke",
  ],
  [
    "vite",
    "src/simulator/mockFetch.ts",
    "alias simulator fetch for the desktop simulator smoke",
  ],
  [
    "vite",
    "src/simulator/mockFetchDittoAPI.ts",
    "alias simulator API responses for the desktop simulator smoke",
  ],
  [
    "viteSimulator",
    "src/simulator/SimulatorEntry.tsx",
    "keep the simulator library entrypoint explicit",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [snippet, reason] of [
  [
    "createSignal<any | null>(simulatorUser)",
    "model simulator auth state reactively",
  ],
  [
    "signOutSimulatorAuthForSmoke",
    "expose deterministic sign-out behavior to desktop simulator smoke",
  ],
  [
    "getSimulatorAuthSmokeState",
    "expose simulator auth state to the desktop smoke probe",
  ],
  [
    "setActiveSimulatorUser?.(null)",
    "drive the mounted simulator auth provider into a signed-out state",
  ],
]) {
  requireIncludes(
    "simulatorAuthProvider",
    snippet,
    `simulator auth provider must ${reason}`
  )
}

for (const [fileKey, snippet, reason] of [
  [
    "simulatorFetch",
    "getSimulatorPlatform",
    "derive simulator API platform headers from the active runtime",
  ],
  [
    "simulatorFetch",
    'window.dittoDesktop?.platform === "electron"',
    "detect Electron desktop simulator requests",
  ],
  [
    "simulatorFetch",
    'headers.set("X-Platform", getSimulatorPlatform())',
    "send desktop platform headers from the Electron simulator shell",
  ],
  [
    "simulatorFetchTest",
    "uses the desktop platform header inside the Electron simulator shell",
    "cover desktop simulator platform headers",
  ],
  [
    "simulatorFetchTest",
    "uses the web platform header for fallback simulator API requests",
    "cover normal simulator web platform headers",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [fileKey, snippet, reason] of [
  [
    "main",
    "desktop:smoke-persist-window-state",
    "provide a deterministic smoke-only window-state persistence hook",
  ],
  [
    "main",
    "DITTO_DESKTOP_ENABLE_SMOKE_HOOKS",
    "guard the smoke-only persistence hook behind an environment flag",
  ],
  [
    "preload",
    "persistWindowStateForSmoke",
    "expose the smoke-only persistence hook through the typed bridge",
  ],
  [
    "smoke",
    "persistWindowStateForSmoke",
    "exercise the guarded persistence hook in desktop smoke",
  ],
]) {
  requireIncludes(fileKey, snippet, `${files[fileKey]} must ${reason}`)
}

for (const [snippet, reason] of [
  [
    "getDesktopSmokeState",
    "expose a stable in-renderer desktop smoke state probe",
  ],
  [
    "fetchDittoAPIOrThrow",
    "exercise the simulator's authenticated Ditto API replacement",
  ],
  [
    "SimulatorArtifactReadSchema",
    "validate artifact read responses before smoke assertions use them",
  ],
  [
    "hasArtifactContent",
    "report seeded artifact content availability to the desktop smoke harness",
  ],
  [
    "hasConversationContent",
    "report seeded conversation content availability to the desktop smoke harness",
  ],
  [
    "hasUserContent",
    "report authenticated simulator user state to the desktop smoke harness",
  ],
  [
    "hasTOSAccepted",
    "report desktop smoke TOS state to the desktop smoke harness",
  ],
  [
    "hasSessionContent",
    "report seeded session state to the desktop smoke harness",
  ],
  [
    "hasSignOutState",
    "report simulator sign-out behavior to the desktop smoke harness",
  ],
  [
    "signOutSimulatorAuthForSmoke",
    "exercise the simulator sign-out path after authenticated smoke checks",
  ],
  [
    "hasStreamStatus",
    "report mocked prompt stream status to the desktop smoke harness",
  ],
  [
    "hasAgentJobContent",
    "report agent job endpoint coverage to the desktop smoke harness",
  ],
  [
    "hasArtifactRoundTrip",
    "report generated artifact round-trip coverage to the desktop smoke harness",
  ],
  [
    "addSimulatorConversation",
    "record a deterministic incremental-output fixture in simulator conversation state",
  ],
  [
    "desktopSmokeProbe",
    "write renderer probe status to DOM data attributes for stable Electron smoke waits",
  ],
  [
    "desktopSmokeArtifactTitleOk",
    "write artifact title verification to DOM data attributes",
  ],
  [
    "Google Drive Access Rollout Memo",
    "verify the seeded artifact identity before setting the DOM verdict",
  ],
  [
    "desktopSmokeConversationCountOk",
    "write conversation count verification to DOM data attributes",
  ],
]) {
  requireIncludes(
    "simulatorDesktopSmokeProbe",
    snippet,
    `desktop simulator smoke probe must ${reason}`
  )
}

for (const [snippet, reason] of [
  ['process.argv.includes("--simulator")', "accept a simulator smoke mode"],
  ["startSimulatorForSmoke", "start the simulator server for desktop smoke"],
  [
    "body.platform-desktop-app",
    "verify the real renderer receives desktop platform state",
  ],
  [
    "data-desktop-smoke-conversation-content",
    "verify seeded conversation data is available through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-artifact-content",
    "verify seeded artifact content is available through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-artifact-round-trip",
    "verify generated artifact round-trip coverage through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-artifact-title-ok",
    "verify seeded artifact identity through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-conversation-count-ok",
    "verify seeded conversation count through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-session-content",
    "verify seeded session data is available through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-sign-out-state",
    "verify simulator sign-out behavior through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-stream-status",
    "verify prompt stream status is available through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-streaming-content",
    "verify deterministic incremental-output content through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-agent-job-ok",
    "verify agent job endpoint coverage through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-tos-accepted",
    "verify TOS state through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-user-content",
    "verify authenticated simulator user state through the desktop simulator smoke",
  ],
  [
    "data-desktop-smoke-probe",
    "wait on renderer-written probe state without a brittle in-page callback",
  ],
  [
    "Observed attributes",
    "report simulator smoke body data attributes when the probe fails",
  ],
  [
    "Desktop simulator smoke loaded",
    "report the simulator app URL loaded in Electron",
  ],
  [
    "platform-desktop-app",
    "verify desktop platform styling is active in the real renderer",
  ],
]) {
  requireIncludes("smoke", snippet, `desktop simulator smoke must ${reason}`)
}

for (const command of ["bun run build", "bun run cap:build"]) {
  requireIncludes(
    "workflow",
    command,
    `desktop artifacts workflow must run ${command} to protect shared web/mobile builds`
  )
  requireIncludes(
    "qa",
    command,
    `manual QA checklist must include ${command} to protect shared web/mobile builds`
  )
}

requireIncludes(
  "workflow",
  "workflow_dispatch:",
  "desktop artifact workflow must support manual internal builds"
)
requireIncludes(
  "workflow",
  "release_channel:",
  "manual workflow dispatch must allow selecting a desktop release channel"
)
requireIncludes(
  "workflow",
  "Resolve desktop wrapped URL",
  "desktop artifacts workflow must resolve release-channel URLs before building"
)
requireIncludes(
  "workflow",
  "node scripts/desktop-url-config.mjs",
  "desktop artifacts workflow must use the shared desktop URL resolver"
)
requireIncludes(
  "workflow",
  "--release-channel",
  "desktop artifacts workflow must pass release-channel input to the shared resolver"
)
requireIncludes(
  "workflow",
  "github.event.inputs.release_channel || 'production'",
  "desktop artifacts workflow must default manual release-channel input to production"
)
requireIncludes(
  "workflow",
  "--wrapped-url",
  "desktop artifacts workflow must pass manual hosted URL overrides to the shared resolver"
)
requireIncludes(
  "workflow",
  "github.event.inputs.wrapped_url || ''",
  "desktop artifacts workflow must default manual hosted URL override to empty"
)
requireIncludes(
  "workflow",
  '--github-output "$GITHUB_OUTPUT"',
  "desktop artifacts workflow must expose shared resolver outputs to later steps"
)
requireIncludes(
  "workflow",
  "steps.desktop-url.outputs.release_channel",
  "desktop artifacts workflow must expose the resolved release channel"
)
requireIncludes(
  "workflow",
  "steps.desktop-url.outputs.wrapped_url",
  "desktop artifacts workflow must expose the resolved wrapped URL"
)
requireIncludes(
  "workflow",
  "DITTO_DESKTOP_URL: ${{ steps.desktop-url.outputs.explicit_wrapped_url }}",
  "desktop artifacts workflow must let release-channel fallback run when no explicit URL override is provided"
)
requireIncludes(
  "workflow",
  "wrapped_url:",
  "manual workflow dispatch must allow a hosted app URL override"
)
requireIncludes(
  "workflow",
  'DITTO_DESKTOP_SMOKE_MODE="hosted"',
  "manual workflow dispatch must smoke the wrapped hosted app"
)
requireIncludes(
  "workflow",
  "xvfb-run -a env",
  "Linux packaged smoke must run under xvfb"
)
requireIncludes(
  "workflow",
  "retention-days: 14",
  "unsigned internal artifacts should have explicit short retention"
)
requireIncludes(
  "workflow",
  "if-no-files-found: error",
  "artifact upload must fail when packaging did not produce files"
)

for (const evidenceField of [
  "GitHub Actions run URL",
  "macOS artifact name",
  "Windows artifact name",
  "Linux artifact name",
  "Local smoke output",
  "Hosted smoke output",
  "Simulator smoke output",
  "Metrics output",
  "Metrics job summary",
  "Artifact manifest text",
  "Artifact manifest JSON",
  "Manifest schema version",
  "Manifest git SHA",
  "Manifest dirty state",
  "Manifest release channel",
  "Manifest wrapped URL",
  "Manifest package version",
  "Manifest Node version",
  "Manifest Bun version",
  "Manifest Electron stack",
  "Actions job summary",
]) {
  requireIncludes(
    "qa",
    evidenceField,
    `manual QA checklist must capture ${evidenceField}`
  )
}

for (const evidenceGate of [
  "Release Evidence Gates",
  "Desktop Artifacts",
  "release/desktop/metrics.json",
  "Desktop Artifacts job summary metrics table",
  "release/desktop/artifact-manifest.json",
  "release/desktop/artifact-manifest.txt",
  "SHA-256 checksums",
  "manifest schema version",
  "release channel",
  "dirty-worktree state, and Node/Bun/Electron build-tool versions",
  "Node/Bun/Electron build-tool versions",
  "GitHub Actions job summary",
  "simulator desktop smoke output for the mocked authenticated renderer load",
  "seeded conversation/artifact data-path check",
  "simulator sign-out state",
  "Google Drive Access Rollout Memo",
  "authenticated provider results for Google, GitHub, Apple, and Twitter/X",
  "core hosted-app results for chat, streaming output, file upload, artifact",
  "clean-profile install, launch, and removal results",
  "They do not prove Firebase provider auth",
  "is treated as a build/runtime launch override",
  "set `DITTO_DESKTOP_WRAPPED_URL` if",
]) {
  requireIncludes(
    "docs",
    evidenceGate,
    `desktop docs must state release evidence gate: ${evidenceGate}`
  )
}

for (const acceptanceEvidence of [
  "Issue #1482 Acceptance Evidence",
  "Web build still works",
  "Capacitor path still works",
  "Desktop dev command launches",
  "Desktop dist creates artifacts",
  "Packaged app loads Ditto",
  "Auth, chat, streaming, files, sign-out",
  "Renderer has no direct Node access",
  "External navigation is allowlisted",
  "#956 comparison is included",
  "Desktop Artifacts run for the exact commit",
  "macOS, Windows, and Linux CI artifact matrix",
  "Real hosted authenticated QA",
  "Google/GitHub/Apple/Twitter-X and core hosted QA",
  "Hosted-app deployment containing this renderer code",
  "Internal unsigned release decisions",
]) {
  requireIncludes(
    "docs",
    acceptanceEvidence,
    `desktop docs must map issue #1482 acceptance evidence: ${acceptanceEvidence}`
  )
}

for (const provider of ["Google", "GitHub", "Apple", "Twitter/X"]) {
  requireMatches(
    "qa",
    new RegExp(`\\| ${provider.replace("/", "\\/")}\\s+\\|`),
    `manual QA checklist must cover ${provider} auth`
  )
}

for (const checklistItem of [
  "Confirm no PWA service worker update prompt appears in the desktop app.",
  "Confirm the app starts with the Ditto icon and the app name is `Ditto`.",
  "Send a plain text chat message.",
  "Receive streaming assistant output without freezing the window.",
  "Start a new chat with `Cmd/Ctrl+N`.",
  "Open Settings with `Cmd/Ctrl+,`.",
  "Open a file or file preview from the app.",
  "Upload a small file and confirm it is available in chat context.",
  "Generate or open an artifact preview.",
  "Open a normal external link and confirm it opens in the system browser.",
  "Open Stripe checkout or portal from Settings and confirm it opens in the",
  "Sign out and confirm the signed-out state survives app restart.",
  "Quit and relaunch; the authenticated session is preserved.",
  "Resize or move the window, quit, and relaunch; size and position are",
  "Reload and DevTools menu items are absent in the packaged app.",
  "Copy, paste, select all, zoom, and fullscreen menu roles work.",
  "App logs are written under the platform app logs directory without",
]) {
  requireIncludes(
    "qa",
    checklistItem,
    `manual QA checklist must include ${checklistItem}`
  )
}

requireIncludes(
  "docs",
  "signing and notarization are intentionally not",
  "desktop docs must state signing is deferred for the internal release"
)
requireIncludes(
  "docs",
  "xattr -dr com.apple.quarantine",
  "desktop docs must explain macOS unsigned internal install handling"
)
requireIncludes(
  "qa",
  "unsigned-build OS trust prompt",
  "manual QA checklist must capture unsigned-build OS trust prompts"
)
requireIncludes(
  "docs",
  "artifactName: `${productName}-${version}-${os}-${arch}.${ext}`",
  "desktop docs must document the electron-builder artifact naming template"
)
for (const expectedPath of [
  "release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto",
  "release/desktop/mac/Ditto.app/Contents/MacOS/Ditto",
  "release/desktop/win-unpacked/Ditto.exe",
  "release/desktop/linux-unpacked/Ditto",
]) {
  requireIncludes(
    "docs",
    expectedPath,
    `desktop docs must document smoke executable path ${expectedPath}`
  )
  requireIncludes(
    "workflow",
    expectedPath,
    `desktop workflow must smoke executable path ${expectedPath}`
  )
}
requireIncludes(
  "docs",
  "Desktop native notifications, tray behavior, global shortcuts",
  "desktop docs must keep native desktop features out of the MVP scope"
)
requireIncludes(
  "docs",
  "updater UX are intentionally outside the MVP",
  "desktop docs must keep updater UX out of the unsigned internal MVP scope"
)
requireIncludes(
  "docs",
  "Comparison To #956",
  "desktop docs must include the required comparison to the Electrobun issue"
)

assert.equal(
  packageManifest.main,
  "dist-electron/main/main.js",
  "package.json must point Electron at the built main process entry"
)
assert.equal(
  typeof packageManifest.description,
  "string",
  "package.json must define package description for desktop artifacts"
)
assert.ok(
  packageManifest.description.length > 0,
  "package.json package description must not be empty"
)
assert.equal(
  typeof packageManifest.author,
  "string",
  "package.json must define package author for desktop artifacts"
)
assert.ok(
  packageManifest.author.length > 0,
  "package.json package author must not be empty"
)
for (const dependencySection of ["dependencies", "devDependencies"]) {
  assert.equal(
    packageManifest[dependencySection]?.["electron-updater"],
    undefined,
    `package.json ${dependencySection} must not include electron-updater before signing and update-feed work`
  )
}

for (const [script, expectedCommand] of Object.entries({
  build: "vite build",
  "cap:build":
    "vite build --mode capacitor && cap sync ios && cap sync android",
  "desktop:build": "electron-vite build --config electron.vite.config.ts",
  "desktop:dev": "bun scripts/desktop-dev.ts",
  "desktop:install-electron": "node node_modules/electron/install.js",
  "desktop:dist": "bun run desktop:build && electron-builder --publish never",
  "desktop:artifact-manifest": "node scripts/desktop-artifact-manifest.mjs",
  "desktop:metrics": "node scripts/tests/desktop-metrics.mjs",
  "desktop:metrics-summary": "node scripts/desktop-metrics-summary.mjs",
  "desktop:pack": "bun run desktop:build && electron-builder --dir",
  "desktop:typecheck": "tsgo -p tsconfig.desktop.json",
  "generate:desktop-icons": "node scripts/generate-desktop-icons.mjs",
  "test:desktop-dev-smoke": "node scripts/tests/desktop-dev-smoke.mjs",
  "test:desktop-install-smoke": "node scripts/tests/desktop-install-smoke.mjs",
  "test:desktop-release": "node scripts/tests/desktop-release-audit.mjs",
  "test:desktop-security":
    "bun run desktop:build && node scripts/tests/desktop-security-audit.mjs",
  "test:desktop-smoke":
    "bun run desktop:build && node scripts/tests/desktop-smoke.mjs",
  "test:desktop-simulator-smoke":
    "bun run desktop:build && node scripts/tests/desktop-smoke.mjs --simulator",
})) {
  assert.equal(
    packageManifest.scripts?.[script],
    expectedCommand,
    `package.json script ${script} must be ${expectedCommand}`
  )
}

for (const [dependency, expectedVersion] of Object.entries({
  electron: "42.3.0",
  "electron-builder": "26.8.1",
  "electron-vite": "5.0.0",
})) {
  assert.equal(
    packageManifest.devDependencies?.[dependency],
    expectedVersion,
    `package.json must use ${dependency}@${expectedVersion} for the desktop implementation`
  )
}

console.log("Desktop release audit passed")
