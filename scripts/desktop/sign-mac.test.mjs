import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const {
  BROWSER_LAUNCHER_BUNDLE_ID,
  buildAdjustedSignOptions,
  EMBEDDED_HELPER_APPS,
  isBrowserLauncherAppPath,
  isHelperAppPath,
  isSidecarPath,
  resolveNotaryCredentials,
  SIDECAR_ENTITLEMENTS,
} = require("./sign-mac.cjs")

const APP = "/tmp/release/Ditto.app"
const MAIN_ENTITLEMENTS = "/repo/desktop/entitlements.mac.plist"

test("identifies sidecar binaries, Ditto Computer Use.app, and Ditto Browser.app paths", () => {
  assert.equal(isSidecarPath(APP, `${APP}/Contents/MacOS/Ditto`), false)
  assert.equal(
    isSidecarPath(
      APP,
      `${APP}/Contents/Frameworks/Ditto Helper (Renderer).app`
    ),
    false
  )
  assert.equal(
    isSidecarPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/ditto-computer-launcher`
    ),
    true
  )
  assert.equal(
    isSidecarPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app/Contents/MacOS/DittoComputerUse`
    ),
    true
  )
  assert.equal(
    isSidecarPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Browser.app/Contents/MacOS/DittoBrowser`
    ),
    true
  )

  assert.equal(
    isHelperAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app`
    ),
    true
  )
  assert.equal(
    isHelperAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app/Contents/MacOS/DittoComputerUse`
    ),
    true
  )
  assert.equal(
    isHelperAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/ditto-computer-launcher`
    ),
    false
  )

  assert.equal(
    isBrowserLauncherAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Browser.app`
    ),
    true
  )
  assert.equal(
    isBrowserLauncherAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Browser.app/Contents/MacOS/DittoBrowser`
    ),
    true
  )
  assert.equal(
    isBrowserLauncherAppPath(
      APP,
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app`
    ),
    false
  )
  assert.equal(BROWSER_LAUNCHER_BUNDLE_ID, "ai.heyditto.browser")
  assert.ok(
    EMBEDDED_HELPER_APPS.some(
      (entry) =>
        entry.name === "Ditto Browser.app" &&
        entry.bundleId === "ai.heyditto.browser"
    )
  )
})

test("buildAdjustedSignOptions restricts sidecar entitlements and skips stapled embedded apps", () => {
  const adjusted = buildAdjustedSignOptions(
    {
      app: APP,
      ignore: (filePath) => filePath.endsWith(".kext"),
      optionsForFile: () => ({
        entitlements: MAIN_ENTITLEMENTS,
        hardenedRuntime: true,
      }),
    },
    {
      sidecarEntitlements: SIDECAR_ENTITLEMENTS,
      skipHelperApp: true,
      skipBrowserLauncherApp: true,
    }
  )

  // Electron main app and helpers keep main entitlements.
  assert.equal(adjusted.optionsForFile(APP).entitlements, MAIN_ENTITLEMENTS)
  assert.equal(
    adjusted.optionsForFile(
      `${APP}/Contents/Frameworks/Ditto Helper (Renderer).app`
    ).entitlements,
    MAIN_ENTITLEMENTS
  )

  // Standalone sidecars receive minimal sidecar entitlements + hardened runtime.
  for (const name of [
    "ditto-codemode-sidecar",
    "ditto-computer-launcher",
    "ditto-computer-use",
    "ditto-device-key",
    "ditto-discord-sidecar",
    "ditto-telegram-sidecar",
    "ditto-security-key",
    "grok",
    "ditto-harness.node",
  ]) {
    const fileOpts = adjusted.optionsForFile(
      `${APP}/Contents/Resources/channel-sidecars/${name}`
    )
    assert.equal(fileOpts.entitlements, SIDECAR_ENTITLEMENTS)
    assert.equal(fileOpts.hardenedRuntime, true)
  }

  // Already-signed and stapled embedded .app bundles are skipped by outer osx-sign
  // so their stapled tickets are preserved and sealed inside Ditto.app.
  assert.equal(
    adjusted.ignore(
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app`
    ),
    true
  )
  assert.equal(
    adjusted.ignore(
      `${APP}/Contents/Resources/channel-sidecars/Ditto Computer Use.app/Contents/MacOS/DittoComputerUse`
    ),
    true
  )
  assert.equal(
    adjusted.ignore(
      `${APP}/Contents/Resources/channel-sidecars/Ditto Browser.app`
    ),
    true
  )
  assert.equal(
    adjusted.ignore(
      `${APP}/Contents/Resources/channel-sidecars/Ditto Browser.app/Contents/MacOS/DittoBrowser`
    ),
    true
  )
  assert.equal(
    adjusted.ignore(
      `${APP}/Contents/Resources/channel-sidecars/ditto-computer-launcher`
    ),
    false
  )
  assert.equal(adjusted.ignore(`${APP}/Contents/PlugIns/foo.kext`), true)

  // When embedded apps were NOT notarized, outer signing must still sign them with sidecar entitlements.
  const withoutNotary = buildAdjustedSignOptions(
    {
      app: APP,
      optionsForFile: () => ({
        entitlements: MAIN_ENTITLEMENTS,
        hardenedRuntime: true,
      }),
    },
    {
      sidecarEntitlements: SIDECAR_ENTITLEMENTS,
      skipHelperApp: false,
      skipBrowserLauncherApp: false,
    }
  )
  for (const embeddedName of ["Ditto Computer Use.app", "Ditto Browser.app"]) {
    const embeddedPath = `${APP}/Contents/Resources/channel-sidecars/${embeddedName}`
    assert.equal(withoutNotary.ignore(embeddedPath), false)
    assert.equal(
      withoutNotary.optionsForFile(embeddedPath).entitlements,
      SIDECAR_ENTITLEMENTS
    )
    assert.equal(
      withoutNotary.optionsForFile(embeddedPath).hardenedRuntime,
      true
    )
  }
})

test("resolveNotaryCredentials supports API key or keychain profile and refuses raw password argv", () => {
  assert.equal(resolveNotaryCredentials({}), null)
  assert.throws(
    () => resolveNotaryCredentials({ APPLE_ID: "a@b.com" }),
    /APPLE_NOTARY_KEYCHAIN_PROFILE/
  )
  assert.throws(
    () =>
      resolveNotaryCredentials({
        APPLE_ID: "a@b.com",
        APPLE_APP_SPECIFIC_PASSWORD: "secret",
        APPLE_TEAM_ID: "HS4W876DT9",
      }),
    /APPLE_NOTARY_KEYCHAIN_PROFILE/
  )
  assert.deepEqual(
    resolveNotaryCredentials({
      APPLE_NOTARY_KEYCHAIN_PROFILE: "ditto-notary",
    }),
    ["--keychain-profile", "ditto-notary"]
  )
  assert.throws(
    () => resolveNotaryCredentials({ APPLE_API_KEY_ID: "KEY123" }),
    /APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER must all be set/
  )
  assert.throws(
    () =>
      resolveNotaryCredentials({
        APPLE_API_KEY: "/nonexistent/key.p8",
        APPLE_API_KEY_ID: "KEY123",
        APPLE_API_ISSUER: "ISSUER456",
      }),
    /APPLE_API_KEY must be the path/
  )
  const fakeKeyFile = fileURLToPath(new URL("./sign-mac.cjs", import.meta.url))
  assert.deepEqual(
    resolveNotaryCredentials({
      APPLE_ID: "stray@example.com",
      APPLE_API_KEY: fakeKeyFile,
      APPLE_API_KEY_ID: "KEY123",
      APPLE_API_ISSUER: "ISSUER456",
    }),
    ["--key", fakeKeyFile, "--key-id", "KEY123", "--issuer", "ISSUER456"]
  )
})
