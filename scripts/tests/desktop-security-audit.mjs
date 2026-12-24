import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"

const files = {
  builder: "electron-builder.yml",
  bundledRenderer: "desktop/bundledRenderer.ts",
  bundledRendererTest: "desktop/bundledRenderer.test.ts",
  logging: "desktop/logging.ts",
  main: "desktop/main.ts",
  menu: "desktop/menu.ts",
  menuTest: "desktop/menu.test.ts",
  oauthConnect: "desktop/oauthConnect.ts",
  oauthConnectTest: "desktop/oauthConnect.test.ts",
  mcpKeys: "src/components/modals/Settings/MCPKeysTabContent.tsx",
  openClawConnect: "src/screens/OpenClawConnect.tsx",
  smoke: "scripts/tests/desktop-smoke.mjs",
  builtMain: "dist-electron/main/main.js",
  builtPreload: "dist-electron/preload/preload.cjs",
  gammaWallet: "desktop/gammaWallet.ts",
  gammaWalletPreload: "desktop/preloadGammaWallet.ts",
  preload: "desktop/preload.ts",
  security: "desktop/security.ts",
  securityTest: "desktop/security.test.ts",
  simulatorAPI: "src/simulator/mockFetchDittoAPI.ts",
}

for (const path of Object.values(files)) {
  if (!existsSync(path)) {
    console.error(`Missing desktop security audit input: ${path}`)
    if (path.startsWith("dist-electron/")) {
      console.error("Run `bun run desktop:build` before this audit.")
    }
    process.exit(1)
  }
}

const contents = Object.fromEntries(
  Object.entries(files).map(([key, path]) => [key, readFileSync(path, "utf8")])
)

function requireIncludes(fileKey, snippet, reason) {
  assert(
    contents[fileKey].includes(snippet),
    `${files[fileKey]} must include ${snippet}: ${reason}`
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

const desktopSourceKeys = ["main", "preload", "security"]
const desktopBuiltKeys = ["builtMain", "builtPreload"]

for (const key of desktopBuiltKeys) {
  const path = files[key]
  const result = spawnSync(process.execPath, ["--check", path], {
    encoding: "utf8",
  })

  assert.equal(
    result.status,
    0,
    `${path} must parse as generated JavaScript before packaging:\n${result.stderr || result.stdout}`
  )
}

for (const key of [...desktopSourceKeys, ...desktopBuiltKeys]) {
  requireNotMatches(
    key,
    /nodeIntegration\s*:\s*true/,
    "Node integration stays off"
  )
  requireNotMatches(
    key,
    /contextIsolation\s*:\s*false/,
    "context isolation stays on"
  )
  requireNotMatches(key, /sandbox\s*:\s*false/, "renderer sandbox stays on")
  requireNotMatches(key, /webSecurity\s*:\s*false/, "web security stays on")
}

requireIncludes(
  "main",
  "app.enableSandbox()",
  "enable Electron sandbox globally"
)
requireIncludes(
  "main",
  "DITTO_DESKTOP_USER_DATA_DIR",
  "smoke and CI launches must be able to isolate Electron app data"
)
requireIncludes(
  "main",
  "DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH",
  "smoke tests must be able to verify allowlisted external handoffs without opening a real browser"
)
requireIncludes(
  "main",
  'app.setPath("userData"',
  "desktop app data path should be overrideable before startup"
)
requireIncludes(
  "main",
  "setPermissionRequestHandler",
  "route renderer permission requests through the desktop policy"
)
requireIncludes(
  "main",
  "setPermissionCheckHandler",
  "route renderer permission checks through the desktop policy"
)
requireIncludes(
  "main",
  "shouldGrantDesktopPermissionRequest",
  "permission request handler must allow only audited desktop permissions"
)
requireIncludes(
  "main",
  "shouldGrantDesktopPermissionCheck",
  "permission check handler must allow only audited desktop permissions"
)
requireIncludes(
  "main",
  "setWindowOpenHandler",
  "all popup windows must pass through the policy"
)
requireIncludes(
  "main",
  'contents.on("did-create-window"',
  "auth popup windows must be tracked separately from the main window"
)
requireIncludes(
  "main",
  'contents.on("will-navigate"',
  "guard top-level navigations"
)
requireIncludes(
  "main",
  'contents.on("will-attach-webview"',
  "block webview attachment"
)
requireIncludes(
  "main",
  'contents.on("context-menu"',
  "show a native context menu for text selection and editable fields"
)
requireIncludes(
  "main",
  "buildDesktopContextMenuTemplate",
  "native context menu contents should be built through a testable helper"
)
requireIncludes(
  "main",
  "openExternalAllowlisted",
  "external browser handoff must use allowlist checks"
)
requireIncludes(
  "main",
  "recordExternalOpenForSmoke",
  "allowed external handoffs should be observable in CI without changing production shell.openExternal behavior"
)
requireIncludes(
  "main",
  "shell.openExternal(url)",
  "production external handoff must still use Electron shell.openExternal"
)
requireIncludes(
  "main",
  "isAllowedExternalURL",
  "external URL validation must be centralized"
)
requireIncludes(
  "main",
  "createSecureWebPreferences",
  "BrowserWindow preferences must come from the secure helper"
)
requireIncludes(
  "main",
  "onHeadersReceived",
  "wrapped app documents should receive a scoped Electron CSP"
)
requireIncludes(
  "main",
  "withDesktopContentSecurityPolicy",
  "CSP injection should use the centralized desktop security helper"
)
requireIncludes(
  "main",
  "app.isPackaged",
  "CSP injection should apply to packaged app launches without constraining Vite dev/smoke pages"
)
requireIncludes(
  "main",
  "new DesktopFileLogger(",
  "desktop logs must route through the redacting DesktopFileLogger"
)
requireIncludes(
  "logging",
  "formatDesktopLogDetail(error)",
  "DesktopFileLogger must pass error details through the redaction helper"
)
requireIncludes(
  "main",
  "sanitizeDesktopLogValue",
  "desktop log messages must be sanitized before being written"
)
requireIncludes(
  "main",
  "allowAuthNavigation",
  "OAuth provider navigation should be limited to auth popup windows"
)
requireIncludes(
  "main",
  "clearDesktopAuthProviderSessionData",
  "desktop sign-out should clear cached OAuth provider sessions"
)
requireIncludes(
  "main",
  'ipcMain.handle("desktop:clear-auth-session"',
  "OAuth provider session cleanup should use a guarded IPC endpoint"
)
requireIncludes(
  "main",
  "DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS",
  "OAuth provider session cleanup should use the centralized provider origin list"
)
requireIncludes(
  "main",
  "...DESKTOP_CONNECTOR_SESSION_ORIGINS",
  "desktop sign-out should clear Slack and Discord connection sessions"
)

requireIncludes(
  "logging",
  "SECRET_ASSIGNMENT_PATTERN",
  "desktop logging redacts common token and session assignments"
)
requireIncludes(
  "logging",
  "SECRET_HEADER_PATTERN",
  "desktop logging redacts common authorization and cookie headers"
)
requireIncludes(
  "logging",
  'url.search = "?[redacted]"',
  "desktop logging redacts URL query strings"
)
requireIncludes(
  "logging",
  'url.hash = "#[redacted]"',
  "desktop logging redacts URL fragments"
)
requireIncludes(
  "smoke",
  "DITTO_DESKTOP_USER_DATA_DIR",
  "smoke tests should isolate Electron app logs and window state"
)
requireIncludes(
  "smoke",
  "DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH",
  "smoke tests should record allowed external handoffs without opening a real browser"
)
requireIncludes(
  "smoke",
  "checkout.stripe.com/desktop-smoke",
  "smoke tests should exercise an allowlisted Stripe external handoff"
)
requireIncludes(
  "smoke",
  "developers.openai.com/codex/mcp",
  "smoke tests should exercise an allowlisted docs external handoff"
)
requireIncludes(
  "smoke",
  "secret-token",
  "smoke tests should exercise desktop log redaction with a synthetic secret"
)
requireIncludes(
  "smoke",
  "desktop.log",
  "smoke tests should verify desktop log output"
)
requireIncludes(
  "smoke",
  "window-state.json",
  "smoke tests should verify persisted Electron window state"
)
requireIncludes(
  "smoke",
  "--use-fake-device-for-media-stream",
  "smoke tests should exercise media permissions without real hardware"
)
requireIncludes(
  "smoke",
  "navigator.mediaDevices.getUserMedia",
  "smoke tests should verify audio media permission requests"
)
requireIncludes(
  "smoke",
  "videoDenied",
  "smoke tests should verify non-audio media requests stay denied"
)
requireIncludes(
  "smoke",
  "navigator.clipboard.writeText",
  "smoke tests should verify trusted clipboard writes"
)
requireIncludes(
  "smoke",
  "clearAuthSession",
  "smoke tests should verify guarded OAuth provider session cleanup"
)
requireIncludes(
  "smoke",
  "OAUTH_PROVIDER_SMOKE_FIXTURES",
  "smoke tests should enumerate OAuth providers with deterministic fixtures"
)
requireIncludes(
  "smoke",
  "FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE",
  "smoke tests should verify Firebase auth callback popup creation"
)
requireIncludes(
  "smoke",
  "Firebase Auth Callback Fixture",
  "smoke tests should include the root heyditto.ai auth callback fixture"
)
for (const providerFixture of [
  "Google OAuth Fixture",
  "GitHub OAuth Fixture",
  "Apple OAuth Fixture",
  "Twitter/X OAuth Fixture",
]) {
  requireIncludes(
    "smoke",
    providerFixture,
    `smoke tests should verify deterministic ${providerFixture} creation`
  )
}
requireIncludes(
  "smoke",
  "assertAuthPopupFixture",
  "smoke tests should verify each auth popup through the same runtime path"
)
requireIncludes(
  "smoke",
  "hasIpcRenderer",
  "smoke tests should verify auth popup renderer isolation"
)
requireIncludes(
  "smoke",
  "fixture.navigationURL",
  "smoke tests should verify marked auth popup navigation"
)

requireIncludes(
  "security",
  "contextIsolation: true",
  "renderer context isolation"
)
requireIncludes(
  "security",
  "isAllowedDesktopAppURL",
  "desktop URL overrides must be restricted to trusted app origins"
)
requireIncludes(
  "security",
  "isLoopbackHost",
  "desktop URL overrides may use loopback only for local dev and smoke tests"
)
requireIncludes(
  "security",
  "AUTH_POPUP_START_PATH_PREFIXES",
  "initial auth popups should be narrower than provider login navigation"
)
requireIncludes(
  "security",
  "AUTH_CALLBACK_HOSTS",
  "Firebase auth callbacks should be allowed only on checked Ditto auth domains"
)
requireIncludes(
  "security",
  "isFirebaseAuthWidgetURL",
  "Firebase auth widget route handling should be centralized for popup and CSP policy"
)
requireIncludes(
  "security",
  '"heyditto.ai"',
  "root heyditto.ai auth callback domain should be supported without allowing arbitrary in-app root-domain navigation"
)
requireIncludes(
  "security",
  "AUTH_POPUP_NAVIGATION_HOSTS",
  "auth popup windows must be able to follow provider login redirects"
)
requireIncludes(
  "security",
  "isAuthPopupNavigationURL",
  "provider login redirects should be allowed only in marked auth popup windows"
)
requireIncludes(
  "security",
  "DESKTOP_CONTENT_SECURITY_POLICY",
  "desktop shell should define a CSP for wrapped app documents"
)
requireIncludes(
  "security",
  "https://apis.google.com",
  "desktop CSP should allow Firebase Auth's Google popup loader script"
)
requireIncludes(
  "security",
  "DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS",
  "desktop OAuth provider session cleanup should avoid app-origin storage"
)
requireIncludes(
  "security",
  "object-src 'none'",
  "desktop CSP should block plugin/object execution"
)
requireIncludes(
  "security",
  "frame-ancestors 'none'",
  "desktop CSP should prevent embedding the app"
)
requireIncludes(
  "security",
  "withDesktopContentSecurityPolicy",
  "desktop CSP injection should be testable in pure policy code"
)
requireIncludes(
  "securityTest",
  "does not inject desktop CSP into Firebase auth widget routes",
  "desktop CSP tests should keep Firebase popup auth widgets unmodified"
)
requireIncludes(
  "security",
  "shouldGrantDesktopPermissionRequest",
  "desktop permission requests should be testable in pure policy code"
)
requireIncludes(
  "security",
  "shouldGrantDesktopPermissionCheck",
  "desktop permission checks should be testable in pure policy code"
)
requireIncludes(
  "security",
  "clipboard-sanitized-write",
  "desktop permission policy should allow audited clipboard writes"
)
requireIncludes(
  "securityTest",
  "allows trusted main-frame clipboard writes",
  "desktop permission policy tests should cover trusted clipboard writes"
)
requireIncludes(
  "securityTest",
  "denies clipboard access outside trusted main-frame writes",
  "desktop permission policy tests should keep clipboard read and untrusted writes denied"
)
requireIncludes(
  "securityTest",
  "allows trusted main-frame audio media permission requests for live mode",
  "desktop permission policy tests should cover trusted microphone access"
)
requireIncludes(
  "securityTest",
  "denies desktop permission requests outside trusted audio capture",
  "desktop permission policy tests should preserve default denial"
)
requireIncludes("security", "nodeIntegration: false", "no renderer Node access")
requireIncludes("security", "sandbox: true", "sandboxed renderer")
requireIncludes(
  "security",
  "webSecurity: true",
  "Chromium web security enabled"
)
requireIncludes(
  "menu",
  "buildDesktopContextMenuTemplate",
  "desktop context menu should be testable in pure menu code"
)
requireIncludes(
  "menu",
  'role: "copy"',
  "desktop context menu should expose copy for selected text"
)
requireIncludes(
  "menuTest",
  "shows copy affordances for selected page text",
  "desktop menu tests should cover selected text context menus"
)
requireMatches(
  "security",
  /const EXTERNAL_WEB_PROTOCOLS = new Set\(\["https:", "http:"\]\)/,
  "only web links (plus the narrow discord: and mailto: rules) may reach shell.openExternal"
)
requireIncludes(
  "security",
  "!EXTERNAL_WEB_PROTOCOLS.has(url.protocol)",
  "non-web schemes (file:, javascript:, custom app protocols) must stay blocked"
)
requireMatches(
  "security",
  /!url\.username &&\s+!url\.password &&\s+!isThisMachineHost\(url\.hostname\)/,
  "credential-bearing links must not open externally"
)
requireIncludes(
  "security",
  "!isThisMachineHost(url.hostname)",
  "chat links must not make the browser reach services on this machine"
)
requireIncludes(
  "securityTest",
  '"https://cadmind.ai/"',
  "desktop policy tests should cover an arbitrary chat link host"
)

for (const docsURL of [
  "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
  "https://developers.openai.com/codex/mcp",
  "https://opencode.ai/docs/cli/#add",
  "https://cursor.com/docs/mcp",
  "https://antigravity.google/docs/mcp",
]) {
  requireIncludes(
    "mcpKeys",
    docsURL,
    `MCP setup docs link ${docsURL} is a first-party Settings destination`
  )
  requireIncludes(
    "securityTest",
    docsURL,
    `desktop policy tests should cover MCP setup docs link ${docsURL}`
  )
}

for (const docsURL of [
  "https://openrouter.ai/keys",
  "https://platform.openai.com/api-keys",
  "https://console.anthropic.com/settings/keys",
  "https://build.nvidia.com/",
  "https://cloud.cerebras.ai/platform/",
  "https://chutes.ai/app/api",
  "https://www.desearch.ai/docs/guide/apis/api-keys",
  "https://api.search.brave.com/app/keys",
  "https://www.perplexity.ai/settings/api",
  "https://platform.parallel.ai/settings/api-keys",
  "https://dashboard.exa.ai/api-keys",
  "https://jina.ai/api-dashboard/",
  "https://www.firecrawl.dev/app/api-keys",
]) {
  requireIncludes(
    "simulatorAPI",
    docsURL,
    `simulator provider docs link ${docsURL} should stay aligned with desktop external navigation`
  )
  requireIncludes(
    "securityTest",
    docsURL,
    `desktop policy tests should cover provider docs link ${docsURL}`
  )
}

for (const docsURL of [
  "https://clawhub.ai/ditto/ditto",
  "https://docs.openclaw.ai/",
  "https://heyditto.ai/docs/openclaw",
]) {
  requireIncludes(
    "openClawConnect",
    docsURL,
    `OpenClaw connect link ${docsURL} is a first-party integration destination`
  )
  requireIncludes(
    "securityTest",
    docsURL,
    `desktop policy tests should cover OpenClaw connect link ${docsURL}`
  )
}

requireIncludes(
  "preload",
  'contextBridge.exposeInMainWorld("dittoDesktop"',
  "preload exposes only the typed Ditto desktop bridge"
)
requireIncludes(
  "preload",
  'ipcRenderer.invoke("desktop:open-external"',
  "renderer can only request allowlisted external opens"
)
requireIncludes(
  "preload",
  'ipcRenderer.invoke("desktop:clear-auth-session"',
  "renderer can request only the guarded desktop auth session cleanup"
)
requireIncludes(
  "preload",
  'ipcRenderer.invoke("desktop:smoke-persist-window-state"',
  "desktop smoke harness can request the guarded window-state persistence hook"
)
requireIncludes(
  "preload",
  "DESKTOP_COMMANDS.has",
  "main-process commands are filtered before callback dispatch"
)
requireIncludes(
  "main",
  'process.env.DITTO_DESKTOP_ENABLE_SMOKE_HOOKS === "true"',
  "smoke-only window-state persistence hook must be disabled in production launches"
)

// The no-sign-in gamma path (DITTO-2803): btauth/1 keys stay in main, the
// renderer reaches only named operations, and signing is allowlisted.
requireIncludes(
  "gammaWallet",
  "options.trustedSender(event)",
  "gamma payment hotkey IPC answers only the desktop app's own page"
)
requireIncludes(
  "gammaWallet",
  "isAllowedGammaRequest(services, method, url)",
  "btauth/1 signatures are issued only for allowlisted Ditto Router routes"
)
requireIncludes(
  "gammaWallet",
  'redirect: "error"',
  "signed requests never follow a redirect to another target"
)
requireNotMatches(
  "gammaWallet",
  /\/api\/v5\/auth\//,
  "the gamma path never calls Ditto account auth"
)
requireNotMatches(
  "gammaWalletPreload",
  /from "\.\/gammaWallet"|safeStorage|from "node:/,
  "the gamma preload must not import main-process code or secrets"
)
for (const key of ["builtPreload"]) {
  requireNotMatches(
    key,
    /safeStorage|decryptString|sr25519Sign/,
    "no key material or signing code ships in the renderer preload"
  )
}

for (const key of ["preload", "builtPreload"]) {
  requireNotMatches(
    key,
    /exposeInMainWorld\(["'](?:ipcRenderer|shell|fs|process|require)["']/,
    "preload must not expose raw Electron, filesystem, process, or require APIs"
  )
}

requireNotMatches(
  "builtMain",
  /Electron failed to install correctly|getElectronPath/,
  "main bundle must externalize Electron instead of bundling the npm launcher"
)
requireNotMatches(
  "builtMain",
  /\b(?:const|let|var)\s+__dirname\b/,
  "ESM main bundle must not redeclare __dirname"
)
requireMatches(
  "builtMain",
  /from "electron"/,
  "main bundle imports Electron as a runtime module"
)
requireMatches(
  "builtPreload",
  /require\("electron"\)/,
  "sandboxed preload is emitted as CommonJS"
)
requireIncludes(
  "builtPreload",
  'exposeInMainWorld("dittoDesktop"',
  "built preload exposes the desktop bridge"
)
requireIncludes(
  "main",
  "protocol.registerSchemesAsPrivileged([BUNDLED_APP_SCHEME_PRIVILEGE])",
  "bundled local renderer scheme must be registered as privileged before app ready"
)
requireIncludes(
  "main",
  "registerBundledRendererProtocol(",
  "packaged desktop must serve its locally bundled renderer via the hardened protocol handler"
)
requireIncludes(
  "bundledRenderer",
  "BUNDLED_APP_ORIGIN = `${BUNDLED_APP_SCHEME}://${BUNDLED_APP_HOST}`",
  "bundled renderer defines a single canonical local origin"
)
requireIncludes(
  "bundledRenderer",
  "allowServiceWorkers: false",
  "bundled desktop scheme must disable service workers so signed bundle assets cannot be shadowed"
)
requireIncludes(
  "bundledRenderer",
  "realpathSync",
  "bundled renderer protocol handler must block symlink escapes outside the renderer root"
)
requireIncludes(
  "bundledRendererTest",
  "blocks path traversal, malformed encodings, and symlink escapes",
  "bundled renderer tests must cover path traversal and symlink escape blocking"
)
requireIncludes(
  "security",
  "BUNDLED_APP_URL",
  "packaged desktop must default to the local bundled renderer URL"
)
requireIncludes(
  "security",
  "isBundledAppURL",
  "desktop URL policy must validate the exact bundled renderer origin"
)
requireNotMatches(
  "security",
  /DEFAULT_HOSTED_APP_URL|RELEASE_CHANNEL_APP_URLS|TRUSTED_APP_HOSTS/,
  "packaged desktop security policy must not default to or trust remote hosted UI origins"
)
requireIncludes(
  "securityTest",
  "refuses remote main-window URLs in packaged builds",
  "desktop security tests must prove packaged builds refuse remote main-window URLs"
)
requireIncludes(
  "securityTest",
  "locks trusted app URLs strictly to the active desktop app origin",
  "desktop security tests must prove trusted app checks stay locked to the active local origin"
)
requireIncludes(
  "builder",
  "asar: true",
  "desktop app is packaged as an ASAR archive"
)
requireIncludes(
  "builder",
  "dist-renderer/**",
  "desktop app packages the locally built renderer inside the signed ASAR archive"
)
requireIncludes(
  "main",
  'ipcMain.handle("desktop:oauth-authorize"',
  "desktop connector OAuth bridge must be registered behind trustedSender IPC"
)
requireIncludes(
  "oauthConnect",
  "isAllowedDesktopOAuthRedirectUri(",
  "desktop connector OAuth bridge must restrict intercepted callback URIs to registered Ditto endpoints"
)
requireIncludes(
  "oauthConnect",
  "createSecureWebPreferences(",
  "desktop connector OAuth popup must stay sandboxed and preload-free"
)
requireIncludes(
  "oauthConnectTest",
  "intercepts will-redirect before remote callback loads",
  "desktop connector OAuth tests must cover redirect interception before remote callback execution"
)

console.log("Desktop security audit passed")
