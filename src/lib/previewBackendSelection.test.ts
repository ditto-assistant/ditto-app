import { describe, expect, it } from "vitest"
import {
  aliasAPIURL,
  aliasLane,
  backendPreviewAPIURL,
  backendPreviewName,
  backendPreviewShareURL,
  backroomPreviewAPIURL,
  backroomPreviewLoginURL,
  backroomPreviewName,
  backroomPreviewOrigin,
  backroomPreviewShareURL,
  frontendBackendAction,
  isValidBackendBranch,
  laneHost,
  mintsTestAccounts,
  parseBackendSelection,
  parseFrontendBackendRevisions,
  pinFrontendBackend,
  previewAPIURL,
  probeLane,
  QA_LANE,
  stagingAppLoginURL,
  verifyPinnedBackend,
} from "../../scripts/preview-backend"

describe("PR backend selection", () => {
  it.each(["null", "[]", "3", '"bad"', "{"])(
    "rejects malformed revision map %s before choosing a backend",
    (text) => {
      expect(() => parseFrontendBackendRevisions(text)).toThrow(
        /preview-backend-revisions/
      )
    }
  )
  it("accepts an object revision map", () => {
    expect(parseFrontendBackendRevisions('{"3220":{"branch":"main"}}')).toEqual(
      { "3220": { branch: "main" } }
    )
  })
  it("preserves branch case and slash names", () => {
    expect(
      parseBackendSelection("feat: test [backend:codex/My-Feature]")
    ).toEqual({
      kind: "branch",
      value: "codex/My-Feature",
    })
  })
  it("defaults to the QA lane so every preview can mint test accounts", () => {
    expect(parseBackendSelection("feat: test")).toEqual({
      kind: "alias",
      value: "qa",
      implicit: true,
    })
    // Only the implicit default may fall back to production; a pinned alias is
    // an explicit choice and carries no fallback marker.
    expect(parseBackendSelection("feat: test [backend:qa]")).toEqual({
      kind: "alias",
      value: "qa",
    })
    expect(parseBackendSelection("feat: test [backend:prod]")).toEqual({
      kind: "alias",
      value: "prod",
    })
  })
  it("keeps legacy aliases", () => {
    expect(parseBackendSelection("[backend=STAGING-8]")).toEqual({
      kind: "alias",
      value: "staging-8",
    })
    expect(parseBackendSelection("[backend:staging-16]")).toEqual({
      kind: "alias",
      value: "staging-16",
    })
    // Beyond the named lanes the marker is treated as a backend branch name.
    expect(parseBackendSelection("[backend:staging-17]")).toEqual({
      kind: "branch",
      value: "staging-17",
    })
  })
  it.each([
    "",
    "../main",
    "-main",
    "a.lock",
    "a//b",
    "a/../b",
    "a.",
    "a;id",
    "a\nb",
  ])("rejects unsafe ref %s", (ref) => {
    expect(() => parseBackendSelection("[backend:" + ref + "]")).toThrow()
  })
  it("rejects ambiguous or incomplete markers", () => {
    expect(() =>
      parseBackendSelection("[backend:main] [backend:prod]")
    ).toThrow()
    expect(() => parseBackendSelection("[backend:main")).toThrow()
  })
  it("applies a checked PR-specific pin without changing other previews", () => {
    const branch = "codex/campaign-reward-links"
    const sha = "b8eda92b1ecb1f19943eb1dc320f13faf6f55444"
    const selection = parseBackendSelection(`[backend:${branch}]`)
    const pins = { "3220": { branch, sha } }
    expect(pinFrontendBackend(selection, 3220, pins)).toEqual({
      ...selection,
      sha,
    })
    expect(
      frontendBackendAction("deploy", pinFrontendBackend(selection, 3220, pins))
    ).toBe("status")
    expect(pinFrontendBackend(selection, 3205, pins)).toBe(selection)
    expect(() =>
      pinFrontendBackend({ kind: "alias", value: "prod" }, 3220, pins)
    ).toThrow()
    expect(() =>
      pinFrontendBackend({ kind: "branch", value: "main" }, 3220, pins)
    ).toThrow()
    expect(() =>
      pinFrontendBackend({ ...selection, sha: "0".repeat(40) }, 3220, pins)
    ).toThrow()
    expect(() =>
      pinFrontendBackend(selection, 3220, { "3220": { branch, sha: "abc" } })
    ).toThrow()
    expect(() =>
      pinFrontendBackend(selection, 3220, { "3220": null })
    ).toThrow()
  })
  it("allows teardown after the title conflicts with a committed revision pin", () => {
    const selection = parseBackendSelection("[backend:main]")
    const pins = {
      "3220": { branch: "codex/campaign-reward-links", sha: "b".repeat(40) },
    }
    expect(() => pinFrontendBackend(selection, 3220, pins)).toThrow()
    const cleanupSelection = pinFrontendBackend(
      selection,
      3220,
      pins,
      "destroy"
    )
    expect(cleanupSelection).toBe(selection)
    expect(frontendBackendAction("destroy", cleanupSelection)).toBe("destroy")
    expect(
      pinFrontendBackend(selection, 3220, { "3220": null }, "destroy")
    ).toBe(selection)
  })
  it("reuses an exact existing branch revision for UI-only deployment", () => {
    const sha = "b8eda92b1ecb1f19943eb1dc320f13faf6f55444"
    const selection = parseBackendSelection(
      `[backend:codex/campaign-reward-links] [backend-sha:${sha}]`
    )
    expect(selection).toEqual({
      kind: "branch",
      value: "codex/campaign-reward-links",
      sha,
    })
    expect(frontendBackendAction("deploy", selection)).toBe("status")
    expect(frontendBackendAction("link", selection)).toBe("link")
    expect(frontendBackendAction("destroy", selection)).toBe("destroy")
    expect(
      frontendBackendAction("deploy", { kind: "branch", value: "main" })
    ).toBe("deploy")
    expect(() =>
      verifyPinnedBackend(selection, { sha, branch: selection.value })
    ).not.toThrow()
    expect(() =>
      verifyPinnedBackend(selection, {
        sha: "0".repeat(40),
        branch: selection.value,
      })
    ).toThrow(/refusing to reset/)
    expect(() =>
      verifyPinnedBackend(selection, { sha, branch: "main" })
    ).toThrow(/refusing to reset/)
    expect(() => verifyPinnedBackend(selection, {})).toThrow(
      /refusing to reset/
    )
  })
  it.each([
    "[backend-sha:abc]",
    `[backend-sha:${"a".repeat(40)}]`,
    `[backend:qa] [backend-sha:${"a".repeat(40)}]`,
    `[backend:main] [backend-sha:${"a".repeat(40)}] [backend-sha:${"b".repeat(40)}]`,
    "[backend:main] [backend-sha:",
  ])("rejects an invalid or ambiguous revision pin: %s", (title) => {
    expect(() => parseBackendSelection(title)).toThrow()
  })
  it("derives a first-level HTTPS hostname from a valid PR", () => {
    expect(previewAPIURL(2528)).toBe("https://pr-2528-api.heyditto.ai")
    expect(() => previewAPIURL(-1)).toThrow()
  })
})

describe("backend alias resolution", () => {
  it("maps aliases to their compatibility lane", () => {
    expect(aliasLane("qa")).toBe(QA_LANE)
    // QA runs on the canonical staging lane, so `staging-1` is the same host:
    // manage-preview-backend must therefore skip `link` for both spellings.
    expect(QA_LANE).toBe(1)
    // `staging` is the same lane too — it used to mean 4, which made a bare
    // marker build against a different host than the name implied.
    expect(aliasLane("staging")).toBe(QA_LANE)
    expect(aliasLane("staging-1")).toBe(QA_LANE)
    // Lanes 2..16 are decommissioned: naming one is an error with the
    // alternatives in it, not a preview pinned to a dead hostname.
    expect(() => aliasLane("staging-4")).toThrow(/decommissioned/)
    expect(() => aliasLane("STAGING-12")).toThrow(/decommissioned/)
    expect(aliasLane("prod")).toBeNull()
    expect(aliasLane("production")).toBeNull()
    expect(() => aliasLane("nope")).toThrow()
  })
  it("keeps lane 1 on the historical unsuffixed hostnames", () => {
    expect(laneHost(1, "api")).toBe("staging-api.heyditto.ai")
    expect(laneHost(1, "share")).toBe("staging-share.heyditto.ai")
    expect(laneHost(16, "api")).toBe("staging-api-16.heyditto.ai")
    expect(() => laneHost(0, "api")).toThrow()
    expect(() => laneHost(17, "api")).toThrow()
  })
  it("resolves the API URL each alias builds against", () => {
    expect(aliasAPIURL("qa")).toBe("https://staging-api.heyditto.ai")
    expect(aliasAPIURL("staging")).toBe("https://staging-api.heyditto.ai")
    expect(() => aliasAPIURL("staging-4")).toThrow(/decommissioned/)
    expect(aliasAPIURL("prod")).toBe("https://api.heyditto.ai")
  })
  it("mints on every backend except production", () => {
    expect(mintsTestAccounts(parseBackendSelection("feat: test"))).toBe(true)
    expect(mintsTestAccounts(parseBackendSelection("[backend:qa]"))).toBe(true)
    expect(
      mintsTestAccounts(parseBackendSelection("[backend:staging-1]"))
    ).toBe(true)
    expect(mintsTestAccounts(parseBackendSelection("[backend:feat/x]"))).toBe(
      true
    )
    expect(mintsTestAccounts(parseBackendSelection("[backend:prod]"))).toBe(
      false
    )
    expect(
      mintsTestAccounts(parseBackendSelection("[backend:production]"))
    ).toBe(false)
  })
})

describe("compatibility lane probe", () => {
  const response = (body: string, status = 200) =>
    Promise.resolve(new Response(body, { status }))

  it("reports the serving commit from the share service", async () => {
    const seen: string[] = []
    const health = await probeLane(16, ((url: string) => {
      seen.push(url)
      return url.includes("share")
        ? response(
            JSON.stringify({
              serving: true,
              build: { commit: "a".repeat(40) },
            })
          )
        : response(JSON.stringify({ status: "ok", serving: true }))
    }) as unknown as typeof fetch)
    expect(health.ready).toBe(true)
    expect(health.commit).toBe("a".repeat(40))
    expect(seen).toEqual([
      "https://staging-api-16.heyditto.ai/health",
      "https://staging-share-16.heyditto.ai/health",
    ])
  })
  it("treats an undeployed lane's empty 200 as not ready", async () => {
    // DNS and TLS exist for every lane; the edge answers 200 with no body when
    // nothing is deployed behind it.
    const health = await probeLane(16, (() =>
      response("")) as unknown as typeof fetch)
    expect(health.ready).toBe(false)
    expect(health.detail).toContain("not serving a backend")
  })
  it("is not ready when the API reports it is draining", async () => {
    const health = await probeLane(3, (() =>
      response(
        JSON.stringify({ status: "ok", serving: false })
      )) as unknown as typeof fetch)
    expect(health.ready).toBe(false)
  })
  it("stays ready when only the share provenance is missing", async () => {
    const health = await probeLane(3, ((url: string) =>
      url.includes("share")
        ? response("", 502)
        : response(
            JSON.stringify({ serving: true })
          )) as unknown as typeof fetch)
    expect(health.ready).toBe(true)
    expect(health.commit).toBeUndefined()
  })
  it("never throws when the lane is unreachable", async () => {
    const health = await probeLane(9, (() =>
      Promise.reject(new Error("dns failure"))) as unknown as typeof fetch)
    expect(health).toEqual({ ready: false, detail: "dns failure" })
  })
})

describe("backend-only previews", () => {
  it("names the be-N lane and its hosts", () => {
    expect(backendPreviewName(2443)).toBe("be-2443")
    expect(backendPreviewAPIURL(2443)).toBe("https://be-2443-api.heyditto.ai")
    expect(backendPreviewShareURL(2443)).toBe(
      "https://be-2443-share.heyditto.ai"
    )
    expect(() => backendPreviewName(0)).toThrow()
    expect(() => backendPreviewName(Number.NaN)).toThrow()
  })
  it("links QA to the staging frontend with the override on first load", () => {
    expect(stagingAppLoginURL(backendPreviewAPIURL(2443))).toBe(
      "https://staging-app.heyditto.ai/login?apiBase=https://be-2443-api.heyditto.ai"
    )
    // The unencoded value must survive a URLSearchParams round trip, which is
    // what src/lib/apiBase.ts does at boot.
    expect(
      new URL(stagingAppLoginURL(backendPreviewAPIURL(2443))).searchParams.get(
        "apiBase"
      )
    ).toBe("https://be-2443-api.heyditto.ai")
  })
  it("validates backend branch names the same way as PR title markers", () => {
    expect(isValidBackendBranch("codex/My-Feature")).toBe(true)
    expect(isValidBackendBranch("")).toBe(false)
    expect(isValidBackendBranch("a..b")).toBe(false)
    expect(isValidBackendBranch("x/.hidden")).toBe(false)
    expect(isValidBackendBranch("feat/x.lock")).toBe(false)
  })
})

describe("backroom-only preview names (br-N)", () => {
  it("derives every br-N host from the Backroom PR number", () => {
    expect(backroomPreviewName(146)).toBe("br-146")
    expect(backroomPreviewAPIURL(146)).toBe("https://br-146-api.heyditto.ai")
    expect(backroomPreviewShareURL(146)).toBe(
      "https://br-146-share.heyditto.ai"
    )
    expect(backroomPreviewOrigin(146)).toBe(
      "https://br-146-backroom.heyditto.ai"
    )
    expect(backroomPreviewLoginURL(146)).toBe(
      "https://br-146-backroom.heyditto.ai/login"
    )
    expect(() => backroomPreviewName(0)).toThrow(/PR number/)
  })
})

it("rejects an unclosed revision marker alongside a valid branch and SHA", () => {
  const sha = "a".repeat(40)
  expect(() =>
    parseBackendSelection(
      `[backend:codex/test] [backend-sha:${sha}] [backend-sha:`
    )
  ).toThrow("Unclosed backend revision marker")
  expect(
    parseBackendSelection(`[backend:codex/test] [backend-sha:${sha}]`)
  ).toEqual({ kind: "branch", value: "codex/test", sha })
})
