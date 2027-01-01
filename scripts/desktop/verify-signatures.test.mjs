import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "verify-signatures.sh"
)
const TEAM = "HS4W876DT9"

function createFixtureApp(root) {
  const app = path.join(root, "Ditto.app")
  const sidecars = path.join(app, "Contents/Resources/channel-sidecars")
  const helper = path.join(sidecars, "Ditto Computer Use.app")
  const browserLauncher = path.join(sidecars, "Ditto Browser.app")
  mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true })
  mkdirSync(path.join(helper, "Contents/MacOS"), { recursive: true })
  mkdirSync(path.join(browserLauncher, "Contents/MacOS"), { recursive: true })
  mkdirSync(path.join(browserLauncher, "Contents/Resources"), {
    recursive: true,
  })
  writeFileSync(path.join(app, "Contents/Info.plist"), "plist")
  writeFileSync(path.join(helper, "Contents/Info.plist"), "plist")
  writeFileSync(path.join(browserLauncher, "Contents/Info.plist"), "plist")
  writeFileSync(
    path.join(browserLauncher, "Contents/Resources/DittoBrowser.icns"),
    "icns"
  )
  writeFileSync(
    path.join(helper, "Contents/MacOS/DittoComputerUse"),
    "#!/bin/sh\n"
  )
  chmodSync(path.join(helper, "Contents/MacOS/DittoComputerUse"), 0o755)
  mkdirSync(path.join(helper, "Contents/Helpers"), { recursive: true })
  mkdirSync(path.join(helper, "Contents/Resources"), { recursive: true })
  writeFileSync(path.join(helper, "Contents/Helpers/cua-driver"), "#!/bin/sh\n")
  chmodSync(path.join(helper, "Contents/Helpers/cua-driver"), 0o755)
  writeFileSync(
    path.join(helper, "Contents/Resources/engine-policy.yaml"),
    "allow:\n"
  )
  writeFileSync(
    path.join(browserLauncher, "Contents/MacOS/DittoBrowser"),
    "#!/bin/sh\n"
  )
  chmodSync(path.join(browserLauncher, "Contents/MacOS/DittoBrowser"), 0o755)
  for (const name of [
    "ditto-codemode-sidecar",
    "ditto-computer-launcher",
    "ditto-computer-use",
    "ditto-device-key",
    "ditto-discord-sidecar",
    "ditto-telegram-sidecar",
    "ditto-security-key",
  ]) {
    writeFileSync(path.join(sidecars, name), "#!/bin/sh\n")
    chmodSync(path.join(sidecars, name), 0o755)
  }
  return app
}

function writeExecutable(file, body) {
  writeFileSync(file, body)
  chmodSync(file, 0o755)
  return file
}

function runVerifier(root, app, overrides = {}) {
  const binDir = path.join(root, "shims")
  mkdirSync(binDir, { recursive: true })

  const codesign = writeExecutable(
    path.join(binDir, "codesign"),
    `#!/usr/bin/env bash
set -euo pipefail
target="\${@: -1}"
base="$(basename "$target")"
# Match the options only: the path to cua-driver itself contains "-dr".
case "\${*:1:$#-1}" in
  *"--verify"*)
    if [ "\${FAIL_VERIFY:-}" = "$base" ]; then
      echo "$target: code object is not signed at all" >&2
      exit 1
    fi
    exit 0
    ;;
  *"-dv"*)
    id="$base"
    if [ "$base" = "Ditto.app" ]; then id="\${OVERRIDE_APP_ID:-ai.omniaura.ditto.desktop}"; fi
    if [ "$base" = "Ditto Computer Use.app" ]; then id="ai.heyditto.computer-use"; fi
    if [ "$base" = "cua-driver" ]; then id="ai.heyditto.computer-use.engine"; fi
    if [ "$base" = "Ditto Browser.app" ]; then id="ai.heyditto.browser"; fi
    team="\${OVERRIDE_TEAM:-${TEAM}}"
    flags="\${OVERRIDE_FLAGS:-0x10000(runtime)}"
    if [ "\${NO_RUNTIME:-}" = "$base" ]; then flags="0x0(none)"; fi
    cat >&2 <<EOF
Executable=$target
Identifier=$id
CodeDirectory v=20500 size=100 flags=$flags hashes=1+7 location=embedded
Authority=Developer ID Application: Omni Aura LLC ($team)
Timestamp=Dec 3, 2026 at 12:00:00 AM
TeamIdentifier=$team
EOF
    exit 0
    ;;
  *"-dr"*)
    id="$base"
    if [ "$base" = "Ditto.app" ]; then id="\${OVERRIDE_APP_ID:-ai.omniaura.ditto.desktop}"; fi
    if [ "$base" = "Ditto Computer Use.app" ]; then id="ai.heyditto.computer-use"; fi
    if [ "$base" = "cua-driver" ]; then id="ai.heyditto.computer-use.engine"; fi
    if [ "$base" = "Ditto Browser.app" ]; then id="ai.heyditto.browser"; fi
    team="\${OVERRIDE_DR_TEAM:-${TEAM}}"
    if [ "\${WRONG_DR:-}" = "$base" ]; then team="AAAAAAAAAA"; fi
    if [ "\${QUOTED_DR_TEAM:-}" = "1" ]; then
      echo "designated => identifier \\"$id\\" and anchor apple generic and certificate leaf[subject.OU] = \\"$team\\""
    else
      echo "designated => identifier \\"$id\\" and anchor apple generic and certificate leaf[subject.OU] = $team"
    fi
    exit 0
    ;;
  *"--entitlements"*)
    if [ "\${FAIL_ENTITLEMENTS:-}" = "$base" ]; then
      echo "codesign: entitlement decode failed" >&2
      exit 1
    fi
    if [ "$base" = "Ditto.app" ]; then
      printf '%s\n' '<plist><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.device.audio-input</key><true/></dict></plist>'
    elif [ "\${LEAK_ENTITLEMENT:-}" = "$base" ]; then
      printf '%s\n' '<plist><dict><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>'
    else
      printf '%s\n' '<plist><dict></dict></plist>'
    fi
    exit 0
    ;;
esac
`
  )

  const spctl = writeExecutable(
    path.join(binDir, "spctl"),
    `#!/usr/bin/env bash
target="\${@: -1}"
base="$(basename "$target")"
if [ "\${FAIL_SPCTL:-}" = "$base" ]; then
  echo "$target: rejected" >&2
  exit 3
fi
echo "$target: accepted"
echo "source=Notarized Developer ID"
`
  )

  const xcrun = writeExecutable(
    path.join(binDir, "xcrun"),
    `#!/usr/bin/env bash
target="\${@: -1}"
base="$(basename "$target")"
if [ "\${FAIL_STAPLER:-}" = "$base" ]; then
  echo "$base does not have a ticket stapled to it." >&2
  exit 65
fi
echo "The validate action worked!"
`
  )

  const plistBuddy = writeExecutable(
    path.join(binDir, "PlistBuddy"),
    `#!/usr/bin/env bash
cmd="$2"
plist="$3"
if [[ "$plist" == *"Ditto Computer Use.app"* ]]; then
  case "$cmd" in
    *CFBundleIdentifier) echo "ai.heyditto.computer-use" ;;
    *NSAccessibilityUsageDescription) echo "Control apps" ;;
    *NSScreenCaptureUsageDescription) echo "Capture apps" ;;
    *LSUIElement) echo "true" ;;
  esac
elif [[ "$plist" == *"Ditto Browser.app"* ]]; then
  case "$cmd" in
    *CFBundleIdentifier) echo "ai.heyditto.browser" ;;
    *CFBundleIconFile) echo "DittoBrowser.icns" ;;
    *LSUIElement) echo "true" ;;
  esac
else
  case "$cmd" in
    *CFBundleIdentifier) echo "\${OVERRIDE_APP_ID:-ai.omniaura.ditto.desktop}" ;;
    *NSMicrophoneUsageDescription) echo "Mic" ;;
    *NSScreenCaptureUsageDescription)
      if [ "\${MISSING_APP_SCREEN_USAGE:-}" = "1" ]; then exit 1; fi
      echo "Screen"
      ;;
  esac
fi
`
  )

  const extraArgs = overrides._args ?? []
  const envOverrides = { ...overrides }
  delete envOverrides._args
  return spawnSync("bash", [SCRIPT, ...extraArgs, app, TEAM], {
    encoding: "utf8",
    env: {
      ...process.env,
      CODESIGN_BIN: codesign,
      SPCTL_BIN: spctl,
      XCRUN_BIN: xcrun,
      PLIST_BUDDY_BIN: plistBuddy,
      APPLE_CHECK_ATTEMPTS: "1",
      APPLE_CHECK_DELAY_SECONDS: "0",
      ...envOverrides,
    },
  })
}

test("verify-signatures.sh passes when app, helper, and all sidecars are properly signed, notarized, stapled, and minimal", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ditto-verify-sig-"))
  try {
    const app = createFixtureApp(root)
    const res = runVerifier(root, app)
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`)
    assert.match(
      res.stdout,
      /verified_app=1 verified_helper=1 verified_browser_launcher=1 verified_sidecars=7/
    )

    const quoted = runVerifier(root, app, { QUOTED_DR_TEAM: "1" })
    assert.equal(quoted.status, 0, `${quoted.stdout}\n${quoted.stderr}`)

    const customAppId = runVerifier(root, app, {
      OVERRIDE_APP_ID: "ai.omniaura.ditto.desktop.updateqa",
      _args: ["--app-id", "ai.omniaura.ditto.desktop.updateqa"],
    })
    assert.equal(
      customAppId.status,
      0,
      `${customAppId.stdout}\n${customAppId.stderr}`
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("verify-signatures.sh fails on leaked sidecar entitlement, missing helper staple, missing runtime, or missing screen usage copy", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ditto-verify-sig-neg-"))
  try {
    const app = createFixtureApp(root)

    const leakedHelper = runVerifier(root, app, {
      LEAK_ENTITLEMENT: "Ditto Computer Use.app",
    })
    assert.notEqual(leakedHelper.status, 0)
    assert.match(
      leakedHelper.stderr,
      /Ditto Computer Use\.app must not carry hardened-runtime relaxation entitlements/
    )

    const leakedEngine = runVerifier(root, app, {
      LEAK_ENTITLEMENT: "cua-driver",
    })
    assert.notEqual(leakedEngine.status, 0)
    assert.match(
      leakedEngine.stderr,
      /engine must not carry hardened-runtime relaxation entitlements/
    )

    const unpinnedEngine = runVerifier(root, app, { WRONG_DR: "cua-driver" })
    assert.notEqual(unpinnedEngine.status, 0)
    assert.match(
      unpinnedEngine.stderr,
      /engine designated requirement does not pin team/
    )

    const leakedSidecar = runVerifier(root, app, {
      LEAK_ENTITLEMENT: "ditto-computer-launcher",
    })
    assert.notEqual(leakedSidecar.status, 0)
    assert.match(
      leakedSidecar.stderr,
      /Sidecar ditto-computer-launcher must not carry hardened-runtime relaxation entitlements/
    )

    const unstapledHelper = runVerifier(root, app, {
      FAIL_STAPLER: "Ditto Computer Use.app",
    })
    assert.notEqual(unstapledHelper.status, 0)
    assert.match(unstapledHelper.stderr, /does not have a ticket stapled/)

    const noRuntime = runVerifier(root, app, {
      NO_RUNTIME: "ditto-computer-use",
    })
    assert.notEqual(noRuntime.status, 0)
    assert.match(noRuntime.stderr, /missing hardened runtime/)

    const missingUsage = runVerifier(root, app, {
      MISSING_APP_SCREEN_USAGE: "1",
    })
    assert.notEqual(missingUsage.status, 0)
    assert.match(missingUsage.stderr, /NSScreenCaptureUsageDescription/)

    const failedEntitlements = runVerifier(root, app, {
      FAIL_ENTITLEMENTS: "ditto-computer-launcher",
    })
    assert.notEqual(failedEntitlements.status, 0)
    assert.match(failedEntitlements.stderr, /Failed to inspect entitlements/)

    const failedVerify = runVerifier(root, app, {
      FAIL_VERIFY: "Ditto Computer Use.app",
    })
    assert.notEqual(failedVerify.status, 0)

    const leakedBrowser = runVerifier(root, app, {
      LEAK_ENTITLEMENT: "Ditto Browser.app",
    })
    assert.notEqual(leakedBrowser.status, 0)
    assert.match(
      leakedBrowser.stderr,
      /Ditto Browser\.app must not carry hardened-runtime relaxation entitlements/
    )

    const unstapledBrowser = runVerifier(root, app, {
      FAIL_STAPLER: "Ditto Browser.app",
    })
    assert.notEqual(unstapledBrowser.status, 0)
    assert.match(unstapledBrowser.stderr, /does not have a ticket stapled/)

    const noRuntimeBrowser = runVerifier(root, app, {
      NO_RUNTIME: "Ditto Browser.app",
    })
    assert.notEqual(noRuntimeBrowser.status, 0)
    assert.match(noRuntimeBrowser.stderr, /missing hardened runtime/)

    const failedVerifyBrowser = runVerifier(root, app, {
      FAIL_VERIFY: "Ditto Browser.app",
    })
    assert.notEqual(failedVerifyBrowser.status, 0)

    rmSync(
      path.join(app, "Contents/Resources/channel-sidecars/Ditto Browser.app"),
      { recursive: true, force: true }
    )
    const missingBrowser = runVerifier(root, app)
    assert.notEqual(missingBrowser.status, 0)
    assert.match(
      missingBrowser.stderr,
      /Missing bundled Ditto Browser launcher/
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
