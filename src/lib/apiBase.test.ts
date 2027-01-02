import { describe, expect, it } from "vitest"
import {
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  DEV_API_BASE_OPTIONS,
  getAPIBaseURL,
  getBuildAPIBaseURL,
  getConfiguredDevAPIBaseURL,
  getDefaultAPIBaseURL,
  getDevAPIBaseOptionByURL,
  getShareBaseURL,
  hydrateDevAPIBaseURLFromQuery,
  isBuildAPIBasePinned,
  isDevAPIBaseSelectionEnabled,
  isDevSettingsTabVisible,
  mayCarryDittoCredentials,
  normalizeDevAPIBaseURL,
  readDevAPIBaseURLFromSearch,
  resolveShareURL,
  STAGING_API_BASE_OPTIONS,
  STAGING_LANE_COUNT,
  trustedLinkAPIBaseURL,
} from "./apiBase"

const STAGING = "staging-app.heyditto.ai"

describe("apiBase", () => {
  it("enumerates the surviving QA lane followed by production", () => {
    expect(STAGING_LANE_COUNT).toBe(1)
    expect(STAGING_API_BASE_OPTIONS).toHaveLength(1)
    expect(DEV_API_BASE_OPTIONS).toHaveLength(2)
    expect(DEV_API_BASE_OPTIONS.at(-1)?.id).toBe("production")
    expect(DEV_API_BASE_OPTIONS[0]).toEqual({
      id: "staging-1",
      label: "Staging 1",
      host: "staging-api.heyditto.ai",
      url: "https://staging-api.heyditto.ai",
      shareHost: "staging-share.heyditto.ai",
      shareUrl: "https://staging-share.heyditto.ai",
      queryValue: "staging-api",
    })
    // Lanes 2..16 are decommissioned: a stale link or an old localStorage
    // value naming one must not resolve to a host that no longer exists.
    expect(normalizeDevAPIBaseURL("staging-api-2")).toBeNull()
    expect(normalizeDevAPIBaseURL("staging-16")).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://staging-api-4.heyditto.ai")
    ).toBeNull()
    expect(new Set(DEV_API_BASE_OPTIONS.map((option) => option.id)).size).toBe(
      DEV_API_BASE_OPTIONS.length
    )
  })

  it("pins ephemeral previews and derives their share service", () => {
    const url = "https://pr-2528-api.heyditto.ai"
    expect(getBuildAPIBaseURL("staging", url)).toBe(url)
    expect(isBuildAPIBasePinned("staging", url)).toBe(true)
    expect(getBuildAPIBaseURL("production", url)).toBeNull()
    expect(getShareBaseURL(url)).toBe("https://pr-2528-share.heyditto.ai")
    expect(normalizeDevAPIBaseURL("http://pr-2528-api.heyditto.ai")).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://pr-2528-api.heyditto.ai.evil.test")
    ).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://user@pr-2528-api.heyditto.ai")
    ).toBeNull()
  })
  it("enables the selector unless the build backend is pinned", () => {
    expect(isDevAPIBaseSelectionEnabled("staging")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("development")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("production", undefined, STAGING)).toBe(
      true
    )
    expect(isDevAPIBaseSelectionEnabled("simulator")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("staging", "staging-1")).toBe(false)
    expect(isDevAPIBaseSelectionEnabled("production", "prod")).toBe(false)
    expect(
      isDevAPIBaseSelectionEnabled("production", "staging-1", STAGING)
    ).toBe(true)
  })

  it("shows the Dev settings tab in every non-production context, including pinned staging previews", () => {
    // Unpinned non-production builds: visible (selector also editable).
    expect(isDevSettingsTabVisible("staging")).toBe(true)
    expect(isDevSettingsTabVisible("development")).toBe(true)
    expect(isDevSettingsTabVisible("simulator")).toBe(true)
    // Pinned staging preview (e.g. `[backend:staging-1]`): visible but read-only.
    // This is the regression case — the tab must NOT disappear just because the
    // build is pinned.
    expect(isDevSettingsTabVisible("staging", "staging-2")).toBe(true)
    expect(isDevSettingsTabVisible("production", "staging-2")).toBe(false)
    // Real production (unpinned, or pinned to prod): hidden.
    expect(isDevSettingsTabVisible("production")).toBe(false)
    expect(isDevSettingsTabVisible("production", "prod")).toBe(false)
  })

  it("hides the Dev settings tab in native apps regardless of build mode or backend pin", () => {
    expect(isDevSettingsTabVisible("capacitor", undefined, true)).toBe(false)
    expect(isDevSettingsTabVisible("capacitor", "staging-2", true)).toBe(false)
    expect(isDevSettingsTabVisible("development", undefined, true)).toBe(false)
  })

  it("normalizes supported API aliases", () => {
    expect(normalizeDevAPIBaseURL("staging-api")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-1")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api.heyditto.ai")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("https://staging-api.heyditto.ai/path")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-2")).toBeNull()
    expect(normalizeDevAPIBaseURL("staging-api-16")).toBeNull()
    expect(normalizeDevAPIBaseURL("staging-api-17")).toBeNull()
    expect(normalizeDevAPIBaseURL("prod")).toBe("https://api.heyditto.ai")
    expect(normalizeDevAPIBaseURL("production")).toBe("https://api.heyditto.ai")
    expect(normalizeDevAPIBaseURL("https://api.heyditto.ai/path")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("rejects unsupported API hosts", () => {
    expect(normalizeDevAPIBaseURL("https://example.com")).toBeNull()
    expect(normalizeDevAPIBaseURL("localhost:3400")).toBeNull()
  })

  it("reads supported query parameter names", () => {
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(
      readDevAPIBaseURLFromSearch("?dittoApiBase=pr-2528-api.heyditto.ai")
    ).toBe("https://pr-2528-api.heyditto.ai")
    expect(readDevAPIBaseURLFromSearch("?stagingApi=staging-1")).toBe(
      "https://staging-api.heyditto.ai"
    )
    // A link saved while lane 8 existed no longer selects a backend.
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api-8")).toBeNull()
    expect(readDevAPIBaseURLFromSearch("?apiBase=prod")).toBe(
      "https://api.heyditto.ai"
    )
  })

  // Cross-repo contract with the backend chat-platform account-link flow
  // (backend pkg/services/chatplatform/identity.go): the bot DMs an unlinked
  // user a URL of the form
  //   <app>/connect/slack-link?token=<hex>&apiBase=<url-encoded backend origin>
  // and appends `apiBase` as the FULL backend origin (envs.APIBaseURL()), so the
  // opened web app — which otherwise defaults to a different staging backend —
  // consumes the token against the SAME backend that issued it. If this stops
  // resolving, staging account-linking silently breaks. Keep in sync with that
  // backend URL builder.
  it("pins the backend from a chat-platform account-link URL (full-origin apiBase)", () => {
    // Exactly what the backend emits from a pr-N preview: apiBase is the full
    // origin, URL-encoded, alongside the opaque token.
    const search =
      "?token=deadbeefcafe&apiBase=" +
      encodeURIComponent("https://pr-2528-api.heyditto.ai")
    expect(readDevAPIBaseURLFromSearch(search)).toBe(
      "https://pr-2528-api.heyditto.ai"
    )
    // A full-origin value with a trailing path/segment still normalizes.
    expect(
      readDevAPIBaseURLFromSearch(
        "?apiBase=" + encodeURIComponent("https://staging-api.heyditto.ai/")
      )
    ).toBe("https://staging-api.heyditto.ai")
    // Production backend origin normalizes to the canonical prod URL.
    expect(
      readDevAPIBaseURLFromSearch(
        "?apiBase=" + encodeURIComponent("https://api.heyditto.ai")
      )
    ).toBe("https://api.heyditto.ai")
  })

  it("uses production as the built frontend default but preserves local vite dev server default", () => {
    expect(getDefaultAPIBaseURL("development", false)).toBe(
      "https://api.heyditto.ai"
    )
    expect(getDefaultAPIBaseURL("development", true)).toBe(
      "http://localhost:3400"
    )
    expect(getDefaultAPIBaseURL("staging", false)).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("uses the build backend alias as the compile-time API default", () => {
    expect(isBuildAPIBasePinned("staging", "staging-1")).toBe(true)
    expect(getBuildAPIBaseURL("staging", "staging-1")).toBe(
      "https://staging-api.heyditto.ai"
    )
    // `staging` and `qa` are the same lane: the alias names the host the
    // backend's own staging deploys target, not the retired lane 4.
    expect(getBuildAPIBaseURL("staging", "staging")).toBe(
      "https://staging-api.heyditto.ai"
    )
    // The no-marker preview default; must match QA_LANE in
    // scripts/preview-backend.ts, which is what the workflow builds against.
    expect(getBuildAPIBaseURL("staging", "qa")).toBe(
      "https://staging-api.heyditto.ai"
    )
    // A decommissioned lane is not a backend to compile against.
    expect(getBuildAPIBaseURL("staging", "staging-4")).toBeNull()
    expect(getBuildAPIBaseURL("staging", "prod")).toBe(
      "https://api.heyditto.ai"
    )
    expect(getBuildAPIBaseURL("staging", "https://example.com")).toBeNull()
  })

  it("does not allow a production build backend alias to point away from production", () => {
    expect(getBuildAPIBaseURL("production", "staging-1")).toBeNull()
    expect(getBuildAPIBaseURL("production", "prod")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("lets the build backend alias take precedence over legacy env overrides", () => {
    expect(
      getDefaultAPIBaseURL("staging", false, "pr-2528-api", "true", "staging-1")
    ).toBe("https://staging-api.heyditto.ai")
  })

  it("requires an explicit build flag before env can override the default API backend", () => {
    expect(getDefaultAPIBaseURL("capacitor", false, "staging-api")).toBe(
      "https://api.heyditto.ai"
    )
    expect(
      getDefaultAPIBaseURL("capacitor", false, "staging-api", "true")
    ).toBe("https://staging-api.heyditto.ai")
    expect(
      getDefaultAPIBaseURL("capacitor", false, "https://example.com", "true")
    ).toBe("https://api.heyditto.ai")
  })

  it("does not allow build env to redirect production away from production", () => {
    expect(
      getDefaultAPIBaseURL("production", false, "staging-api", "true")
    ).toBe("https://api.heyditto.ai")
  })

  it("maps API backend selections to matching share hosts", () => {
    expect(getShareBaseURL("https://staging-api.heyditto.ai")).toBe(
      "https://staging-share.heyditto.ai"
    )
    expect(getShareBaseURL("https://pr-2528-api.heyditto.ai")).toBe(
      "https://pr-2528-share.heyditto.ai"
    )
    // A decommissioned lane is not a known host, so its share service is not
    // derived either; callers fall back to production share.
    expect(getShareBaseURL("https://staging-api-2.heyditto.ai")).toBe(
      "https://share.heyditto.ai"
    )
    // Unknown API base falls back to the share host embedded in the public URL
    // when it is a known lane's share host.
    expect(
      getShareBaseURL(
        "http://localhost:3400",
        "https://staging-share.heyditto.ai/s/abc"
      )
    ).toBe("https://staging-share.heyditto.ai")
    expect(
      getShareBaseURL(
        "http://localhost:3400",
        "https://staging-share-16.heyditto.ai/s/abc"
      )
    ).toBe("https://share.heyditto.ai")
    expect(getShareBaseURL("https://api.heyditto.ai")).toBe(
      "https://share.heyditto.ai"
    )
  })

  it("rewrites artifact share URLs to the selected share host", () => {
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/share-123",
        "",
        "https://staging-api.heyditto.ai"
      )
    ).toBe("https://staging-share.heyditto.ai/s/share-123")
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/ignored",
        "share-456",
        "https://pr-2528-api.heyditto.ai"
      )
    ).toBe("https://pr-2528-share.heyditto.ai/s/share-456")
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/share-789",
        "share-789",
        "http://localhost:3400"
      )
    ).toBe("https://staging-share.heyditto.ai/s/share-789")
  })
})

describe("backend-only preview hosts (be-N)", () => {
  const url = "https://be-2443-api.heyditto.ai"

  it("accepts be-N-api wherever pr-N-api is accepted", () => {
    expect(normalizeDevAPIBaseURL(url)).toBe(url)
    expect(normalizeDevAPIBaseURL("be-2443-api.heyditto.ai")).toBe(url)
    expect(normalizeDevAPIBaseURL(url + "/")).toBe(url)
    expect(normalizeDevAPIBaseURL("http://be-2443-api.heyditto.ai")).toBeNull()
    expect(normalizeDevAPIBaseURL("https://be-0-api.heyditto.ai")).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://be-2443-api.heyditto.ai.evil.test")
    ).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://be-2443-share.heyditto.ai")
    ).toBeNull()
  })

  it("derives the be-N option and share host", () => {
    expect(getDevAPIBaseOptionByURL(url)).toMatchObject({
      id: "be-2443",
      label: "Backend PR 2443",
      host: "be-2443-api.heyditto.ai",
      shareHost: "be-2443-share.heyditto.ai",
      shareUrl: "https://be-2443-share.heyditto.ai",
      queryValue: url,
    })
    expect(
      getDevAPIBaseOptionByURL("https://pr-2443-api.heyditto.ai")?.id
    ).toBe("pr-2443")
    expect(getShareBaseURL(url)).toBe("https://be-2443-share.heyditto.ai")
    expect(getShareBaseURL(url, "https://be-2443-share.heyditto.ai/x")).toBe(
      "https://be-2443-share.heyditto.ai"
    )
  })

  it("reads the staging-app login link as written in the PR comment", () => {
    // Unencoded, as rendered by scripts/preview-backend.ts stagingAppLoginURL.
    expect(readDevAPIBaseURLFromSearch("?apiBase=" + url)).toBe(url)
    expect(
      readDevAPIBaseURLFromSearch("?apiBase=" + encodeURIComponent(url))
    ).toBe(url)
    expect(
      readDevAPIBaseURLFromSearch("?x=1&dittoApiBase=be-2443-api.heyditto.ai")
    ).toBe(url)
  })

  it("is honoured by unpinned production and staging builds (staging-app)", () => {
    // staging-app.heyditto.ai serves an unpinned build, so the override wins
    // there; a build pinned with VITE_DITTO_BACKEND_ALIAS would ignore it.
    expect(isDevAPIBaseSelectionEnabled("production", undefined, STAGING)).toBe(
      true
    )
    expect(isDevAPIBaseSelectionEnabled("staging", undefined, STAGING)).toBe(
      true
    )
    expect(isDevAPIBaseSelectionEnabled("staging", "staging-1", STAGING)).toBe(
      false
    )
    // A be-N host can only be reached through the override, never compiled in
    // as a production build alias.
    expect(getBuildAPIBaseURL("production", url)).toBeNull()
  })

  it("persists ?apiBase= from the first load into localStorage", () => {
    window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
    window.history.replaceState({}, "", "/login?apiBase=" + url)
    try {
      hydrateDevAPIBaseURLFromQuery()
      expect(window.localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBe(
        url
      )
    } finally {
      window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
      window.history.replaceState({}, "", "/")
    }
  })
})

describe("backroom-only preview hosts (br-N)", () => {
  const url = "https://br-146-api.heyditto.ai"

  it("accepts br-N-api wherever pr-N-api and be-N-api are accepted", () => {
    expect(normalizeDevAPIBaseURL(url)).toBe(url)
    expect(normalizeDevAPIBaseURL("br-146-api.heyditto.ai")).toBe(url)
    expect(normalizeDevAPIBaseURL("https://br-0-api.heyditto.ai")).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://br-146-api.heyditto.ai.evil.test")
    ).toBeNull()
    expect(normalizeDevAPIBaseURL("https://bx-146-api.heyditto.ai")).toBeNull()
  })

  it("derives the br-N option and share host", () => {
    expect(getDevAPIBaseOptionByURL(url)).toMatchObject({
      id: "br-146",
      label: "Backroom PR 146",
      host: "br-146-api.heyditto.ai",
      shareHost: "br-146-share.heyditto.ai",
      shareUrl: "https://br-146-share.heyditto.ai",
      queryValue: url,
    })
    expect(getShareBaseURL(url)).toBe("https://br-146-share.heyditto.ai")
  })
})

describe("link-supplied API bases", () => {
  it("accepts only the production API host in production builds", () => {
    expect(
      trustedLinkAPIBaseURL("https://api.heyditto.ai/", "production")
    ).toBe("https://api.heyditto.ai")
    for (const value of [
      "https://staging-api.heyditto.ai/",
      "https://be-9-api.heyditto.ai",
      "https://pr-4106-api.heyditto.ai",
      "https://attacker.example",
      "https://heyditto.ai.attacker.example",
      "http://localhost:3400",
      "http://staging-api.heyditto.ai",
      "https://pr-1-api.heyditto.ai:444",
      "",
      undefined,
    ]) {
      expect(trustedLinkAPIBaseURL(value, "production")).toBeNull()
    }
  })

  it("accepts staging/preview lanes and loopback backends outside production", () => {
    expect(
      trustedLinkAPIBaseURL("https://staging-api.heyditto.ai/", "staging")
    ).toBe("https://staging-api.heyditto.ai")
    expect(
      trustedLinkAPIBaseURL("https://be-9-api.heyditto.ai", "development")
    ).toBe("https://be-9-api.heyditto.ai")
    expect(trustedLinkAPIBaseURL("http://localhost:3400/", "development")).toBe(
      "http://localhost:3400"
    )
    expect(trustedLinkAPIBaseURL("http://127.0.0.1:3400", "staging")).toBe(
      "http://127.0.0.1:3400"
    )
    expect(
      trustedLinkAPIBaseURL("http://user:pw@localhost:3400", "development")
    ).toBeNull()
    expect(
      trustedLinkAPIBaseURL("https://attacker.example", "development")
    ).toBeNull()
  })

  it("lets credentials reach this origin and production API host only in production", () => {
    const page = "https://app.heyditto.ai/chat"
    for (const url of ["/api/v2/users/me", "https://app.heyditto.ai/x"])
      expect(mayCarryDittoCredentials(url, "production", undefined, page)).toBe(
        true
      )
    expect(
      mayCarryDittoCredentials("https://api.heyditto.ai/x", "production")
    ).toBe(true)
    expect(
      mayCarryDittoCredentials("https://pr-5-api.heyditto.ai/x", "production")
    ).toBe(false)
    expect(
      mayCarryDittoCredentials("https://pr-5-api.heyditto.ai/x", "staging")
    ).toBe(true)
    expect(
      mayCarryDittoCredentials("https://attacker.example/x", "production")
    ).toBe(false)
    expect(mayCarryDittoCredentials("http://localhost:9/x", "production")).toBe(
      false
    )
    expect(
      mayCarryDittoCredentials("http://localhost:9/x", "development")
    ).toBe(true)
  })
})

// The Android, iOS and extension releases are pinned to production but built in
// Vite modes of their own.
describe("apiBase in a build pinned to production", () => {
  const elsewhere = [
    "http://127.0.0.1:9999",
    "http://localhost:3400",
    "http://[::1]:3400",
    "https://staging-api.heyditto.ai",
    "https://pr-123-api.heyditto.ai",
    "https://be-9-api.heyditto.ai",
  ]

  it.each([
    "capacitor",
    "chrome-extension",
    "production",
    "staging",
    "development",
  ])("trusts only the production API in %s mode", (mode) => {
    for (const alias of ["production", "prod", "https://api.heyditto.ai"]) {
      for (const base of elsewhere) {
        expect(trustedLinkAPIBaseURL(base, mode, alias)).toBeNull()
        expect(mayCarryDittoCredentials(`${base}/x`, mode, alias)).toBe(false)
      }
      expect(
        trustedLinkAPIBaseURL("https://api.heyditto.ai/", mode, alias)
      ).toBe("https://api.heyditto.ai")
      expect(
        mayCarryDittoCredentials("https://api.heyditto.ai/x", mode, alias)
      ).toBe(true)
    }
  })

  // Where each release runs, and whether its own origin is a web server.
  it.each([
    ["web", "production", undefined, "https://app.heyditto.ai/chat", true],
    [
      "staging web",
      "production",
      undefined,
      "https://staging-app.heyditto.ai/",
      true,
    ],
    [
      "preview",
      "staging",
      "prod",
      "https://ditto-app-dev--pr1-x.web.app/",
      true,
    ],
    ["Desktop", "production", "production", "ditto-desktop://app/chat", false],
    ["Android", "capacitor", "production", "https://localhost/chat", false],
    ["iOS", "capacitor", "production", "capacitor://localhost/chat", false],
    [
      "extension",
      "chrome-extension",
      "production",
      "chrome-extension://abc/index.html",
      false,
    ],
    ["plain http", "production", "production", "http://localhost:3000/", false],
    ["dev server", "development", undefined, "http://localhost:3000/", true],
  ] as const)(
    "%s: sends credentials to the API, and to its own origin only if that is ours",
    (_name, mode, alias, here, own) => {
      const carries = (url: string) =>
        mayCarryDittoCredentials(url, mode, alias, here)
      expect(carries("https://api.heyditto.ai/x")).toBe(true)
      expect(carries("/relative")).toBe(own)
      expect(carries(new URL("/x", here).href)).toBe(own)
      // Opaque origins all read "null", whoever they belong to.
      for (const url of [
        "custom://attacker.example/x",
        "capacitor://attacker.example/x",
        "ditto-desktop://attacker/x",
        "file:///etc/hosts",
        "data:text/plain,x",
        "https://attacker.example/x",
      ])
        expect(carries(url)).toBe(false)
    }
  )

  it("stays on production whatever host serves it", () => {
    for (const host of ["pr-12-app.heyditto.ai", STAGING, "localhost"])
      expect(getAPIBaseURL(host, "production")).toBe("https://api.heyditto.ai")
    expect(getAPIBaseURL("pr-12-app.heyditto.ai", "")).toBe(
      "https://pr-12-api.heyditto.ai"
    )
  })

  it("leaves local native builds and pinned previews as they were", () => {
    for (const base of elsewhere) {
      for (const [mode, alias] of [
        ["capacitor", undefined],
        ["capacitor", ""],
        ["development", undefined],
        ["staging", "https://pr-123-api.heyditto.ai"],
      ] as const)
        expect(trustedLinkAPIBaseURL(base, mode, alias)).toBe(base)
    }
  })
})

// The live build is unpinned so that QA can point staging-app.heyditto.ai at
// a preview backend. The same build serves the hosts customers use, where a
// link must not be able to move a signed-in customer to another backend
// (DITTO-4371).
describe("apiBase on the production app hosts", () => {
  const preview = "https://be-2443-api.heyditto.ai"
  const production = "app.heyditto.ai"
  const staging = STAGING

  it("turns the backend override off on every host that is not for testing", () => {
    for (const host of [
      production,
      "assistant.heyditto.ai",
      "APP.heyditto.ai",
      "v2.heyditto.ai",
      "ditto-v2.web.app",
      // Firebase's default names for the live site.
      "ditto-app-dev.web.app",
      "ditto-app-dev.firebaseapp.com",
      "app.heyditto.ai.evil.test",
      "staging-app.heyditto.ai.evil.test",
      "ditto-app-dev--pr1.evil.web.app",
      // ditto-desktop://app
      "app",
      "",
    ]) {
      expect(isDevAPIBaseSelectionEnabled("production", undefined, host)).toBe(
        false
      )
      expect(isDevAPIBaseSelectionEnabled("staging", undefined, host)).toBe(
        false
      )
    }
    for (const host of [
      staging,
      "staging-assistant.heyditto.ai",
      "ditto-app-dev--pr12-fix-a1b2c3.web.app",
      "ditto-v2--pr12-fix-a1b2c3.web.app",
    ]) {
      expect(isDevAPIBaseSelectionEnabled("production", undefined, host)).toBe(
        true
      )
    }
  })

  it("allows this computer only on a dev server, never in a packaged app", () => {
    for (const host of [
      "localhost",
      "127.0.0.1",
      "[::1]",
      "192.168.1.20",
      "10.0.0.5",
      "172.16.4.9",
      "studio.local",
    ]) {
      const enabled = (mode: string, isViteDevServer: boolean) =>
        isDevAPIBaseSelectionEnabled(mode, undefined, host, isViteDevServer)
      expect(enabled("development", true)).toBe(true)
      // Capacitor serves the released app from localhost.
      expect(enabled("capacitor", false)).toBe(false)
      expect(enabled("production", false)).toBe(false)
      expect(enabled("production", true)).toBe(false)
    }
    for (const host of ["8.8.8.8", "172.32.0.1", "10.evil.test", "app"])
      expect(
        isDevAPIBaseSelectionEnabled("development", undefined, host, true)
      ).toBe(false)
  })

  it.each([
    production,
    "v2.heyditto.ai",
    "app",
    "ditto-app-dev.web.app",
    "ditto-app-dev.firebaseapp.com",
  ])("deletes an override an earlier version stored on %s", (host) => {
    window.localStorage.setItem(DEV_API_BASE_LOCAL_STORAGE_KEY, preview)
    try {
      expect(hydrateDevAPIBaseURLFromQuery(host)).toBeNull()
      expect(
        window.localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
      ).toBeNull()
      expect(getAPIBaseURL(host)).toBe(getDefaultAPIBaseURL())
    } finally {
      window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
    }
  })

  it("ignores ?apiBase= and stores nothing", () => {
    window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
    window.history.replaceState({}, "", "/?apiBase=" + preview)
    try {
      expect(hydrateDevAPIBaseURLFromQuery(production)).toBeNull()
      expect(
        window.localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
      ).toBeNull()
      expect(hydrateDevAPIBaseURLFromQuery(staging)).toBe(preview)
      expect(window.localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBe(
        preview
      )
    } finally {
      window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
      window.history.replaceState({}, "", "/")
    }
  })

  it("ignores an override already stored in the browser", () => {
    window.localStorage.setItem(DEV_API_BASE_LOCAL_STORAGE_KEY, preview)
    try {
      expect(getConfiguredDevAPIBaseURL(production)).toBeNull()
      expect(getAPIBaseURL(production)).toBe("https://api.heyditto.ai")
      expect(getConfiguredDevAPIBaseURL(staging)).toBe(preview)
      expect(getAPIBaseURL(staging)).toBe(preview)
    } finally {
      window.localStorage.removeItem(DEV_API_BASE_LOCAL_STORAGE_KEY)
    }
  })
})
