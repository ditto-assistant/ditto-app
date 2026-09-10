import { describe, expect, it } from "vitest"
import {
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  DEV_API_BASE_OPTIONS,
  getBuildAPIBaseURL,
  getDefaultAPIBaseURL,
  getDevAPIBaseOptionByURL,
  getShareBaseURL,
  hydrateDevAPIBaseURLFromQuery,
  isBuildAPIBasePinned,
  isDevAPIBaseSelectionEnabled,
  isDevSettingsTabVisible,
  normalizeDevAPIBaseURL,
  readDevAPIBaseURLFromSearch,
  resolveShareURL,
  STAGING_API_BASE_OPTIONS,
  STAGING_LANE_COUNT,
} from "./apiBase"

describe("apiBase", () => {
  it("enumerates 16 compatibility staging lanes followed by production", () => {
    expect(STAGING_LANE_COUNT).toBe(16)
    expect(STAGING_API_BASE_OPTIONS).toHaveLength(16)
    expect(DEV_API_BASE_OPTIONS).toHaveLength(17)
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
    expect(DEV_API_BASE_OPTIONS[15]).toEqual({
      id: "staging-16",
      label: "Staging 16",
      host: "staging-api-16.heyditto.ai",
      url: "https://staging-api-16.heyditto.ai",
      shareHost: "staging-share-16.heyditto.ai",
      shareUrl: "https://staging-share-16.heyditto.ai",
      queryValue: "staging-api-16",
    })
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
    expect(isDevAPIBaseSelectionEnabled("production")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("simulator")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("staging", "staging-2")).toBe(false)
    expect(isDevAPIBaseSelectionEnabled("production", "prod")).toBe(false)
    expect(isDevAPIBaseSelectionEnabled("production", "staging-2")).toBe(true)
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
    expect(normalizeDevAPIBaseURL("staging-api-2")).toBe(
      "https://staging-api-2.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-3.heyditto.ai")).toBe(
      "https://staging-api-3.heyditto.ai"
    )
    expect(
      normalizeDevAPIBaseURL("https://staging-api-4.heyditto.ai/path")
    ).toBe("https://staging-api-4.heyditto.ai")
    expect(normalizeDevAPIBaseURL("staging-api-8")).toBe(
      "https://staging-api-8.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-16")).toBe(
      "https://staging-api-16.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-16")).toBe(
      "https://staging-api-16.heyditto.ai"
    )
    expect(normalizeDevAPIBaseURL("staging-api-17")).toBeNull()
    expect(
      normalizeDevAPIBaseURL("https://staging-api-5.heyditto.ai/path")
    ).toBe("https://staging-api-5.heyditto.ai")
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
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api-2")).toBe(
      "https://staging-api-2.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?dittoApiBase=staging-api-3")).toBe(
      "https://staging-api-3.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?stagingApi=staging-api-4")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(readDevAPIBaseURLFromSearch("?apiBase=staging-api-8")).toBe(
      "https://staging-api-8.heyditto.ai"
    )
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
    // Exactly what the backend emits for staging-6: apiBase is the full origin,
    // URL-encoded, alongside the opaque token.
    const search =
      "?token=deadbeefcafe&apiBase=" +
      encodeURIComponent("https://staging-api-6.heyditto.ai")
    expect(readDevAPIBaseURLFromSearch(search)).toBe(
      "https://staging-api-6.heyditto.ai"
    )
    // A full-origin value with a trailing path/segment still normalizes.
    expect(
      readDevAPIBaseURLFromSearch(
        "?apiBase=" + encodeURIComponent("https://staging-api-2.heyditto.ai/")
      )
    ).toBe("https://staging-api-2.heyditto.ai")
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
    expect(isBuildAPIBasePinned("staging", "staging-2")).toBe(true)
    expect(getBuildAPIBaseURL("staging", "staging-2")).toBe(
      "https://staging-api-2.heyditto.ai"
    )
    // `staging` and `qa` are the same lane: the alias now names the host the
    // backend's own staging deploys target, not lane 4.
    expect(getBuildAPIBaseURL("staging", "staging")).toBe(
      "https://staging-api.heyditto.ai"
    )
    // The no-marker preview default; must match QA_LANE in
    // scripts/preview-backend.ts, which is what the workflow builds against.
    expect(getBuildAPIBaseURL("staging", "qa")).toBe(
      "https://staging-api.heyditto.ai"
    )
    expect(getBuildAPIBaseURL("staging", "staging-4")).toBe(
      "https://staging-api-4.heyditto.ai"
    )
    expect(getBuildAPIBaseURL("staging", "prod")).toBe(
      "https://api.heyditto.ai"
    )
    expect(getBuildAPIBaseURL("staging", "https://example.com")).toBeNull()
  })

  it("does not allow a production build backend alias to point away from production", () => {
    expect(getBuildAPIBaseURL("production", "staging-2")).toBeNull()
    expect(getBuildAPIBaseURL("production", "prod")).toBe(
      "https://api.heyditto.ai"
    )
  })

  it("lets the build backend alias take precedence over legacy env overrides", () => {
    expect(
      getDefaultAPIBaseURL(
        "staging",
        false,
        "staging-api-3",
        "true",
        "staging-2"
      )
    ).toBe("https://staging-api-2.heyditto.ai")
  })

  it("requires an explicit build flag before env can override the default API backend", () => {
    expect(getDefaultAPIBaseURL("capacitor", false, "staging-api-2")).toBe(
      "https://api.heyditto.ai"
    )
    expect(
      getDefaultAPIBaseURL("capacitor", false, "staging-api-2", "true")
    ).toBe("https://staging-api-2.heyditto.ai")
    expect(
      getDefaultAPIBaseURL("capacitor", false, "https://example.com", "true")
    ).toBe("https://api.heyditto.ai")
  })

  it("does not allow build env to redirect production away from production", () => {
    expect(
      getDefaultAPIBaseURL("production", false, "staging-api-2", "true")
    ).toBe("https://api.heyditto.ai")
  })

  it("maps API backend selections to matching share hosts", () => {
    expect(getShareBaseURL("https://staging-api.heyditto.ai")).toBe(
      "https://staging-share.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-2.heyditto.ai")).toBe(
      "https://staging-share-2.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-3.heyditto.ai")).toBe(
      "https://staging-share-3.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-4.heyditto.ai")).toBe(
      "https://staging-share-4.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-5.heyditto.ai")).toBe(
      "https://staging-share-5.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-8.heyditto.ai")).toBe(
      "https://staging-share-8.heyditto.ai"
    )
    expect(getShareBaseURL("https://staging-api-16.heyditto.ai")).toBe(
      "https://staging-share-16.heyditto.ai"
    )
    // Unknown API base falls back to the share host embedded in the public URL
    // when it is a known lane's share host.
    expect(
      getShareBaseURL(
        "http://localhost:3400",
        "https://staging-share-16.heyditto.ai/s/abc"
      )
    ).toBe("https://staging-share-16.heyditto.ai")
    expect(
      getShareBaseURL(
        "http://localhost:3400",
        "https://staging-share-17.heyditto.ai/s/abc"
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
        "https://staging-api-3.heyditto.ai"
      )
    ).toBe("https://staging-share-3.heyditto.ai/s/share-123")
    expect(
      resolveShareURL(
        "https://staging.heyditto.ai/s/ignored",
        "share-456",
        "https://staging-api-8.heyditto.ai"
      )
    ).toBe("https://staging-share-8.heyditto.ai/s/share-456")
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
    expect(isDevAPIBaseSelectionEnabled("production")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("staging")).toBe(true)
    expect(isDevAPIBaseSelectionEnabled("staging", "staging-4")).toBe(false)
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
