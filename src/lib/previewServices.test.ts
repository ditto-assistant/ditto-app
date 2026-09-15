import { describe, expect, it } from "vitest"
import {
  artifactFromChecks,
  type BuildCheck,
  parseServiceSelection,
  verifyBackroomLink,
  verifyUnifiedLink,
} from "../../scripts/preview-services"
const sha = "a".repeat(40)
const check: BuildCheck = {
  name: "Workers Builds: console-platform",
  head_sha: sha,
  conclusion: "success",
  app: { slug: "cloudflare-workers-and-pages" },
  output: {
    summary:
      "Preview URL: https://abc12345-console-platform.omni-aura.workers.dev\nPreview Alias URL: https://codex-branch-console-platform.omni-aura.workers.dev",
  },
}
describe("preview service deployment selection", () => {
  it("defaults only console to main and accepts explicit source refs", () => {
    expect(parseServiceSelection("fix")).toEqual({ console: "main" })
    expect(
      parseServiceSelection(
        "fix [console:codex/test] [landing:qa] [backroom:fix]"
      )
    ).toEqual({ console: "codex/test", landing: "qa", backroom: "fix" })
  })
  it("rejects duplicate and invalid refs", () => {
    expect(() => parseServiceSelection("[console:a] [console:b]")).toThrow()
    expect(() => parseServiceSelection("[landing:../main]")).toThrow()
  })
  it("selects the successful exact-SHA version URL, excluding the branch alias", () => {
    expect(artifactFromChecks("platform", sha, [check])).toEqual({
      sha,
      url: "https://abc12345-console-platform.omni-aura.workers.dev",
    })
  })
  it("rejects wrong SHA, failed builds, untrusted publisher, and alias-only output", () => {
    for (const override of [
      { head_sha: "b".repeat(40) },
      { conclusion: "failure" },
      { app: { slug: "other" } },
      {
        output: {
          summary: "https://branch-console-platform.omni-aura.workers.dev",
        },
      },
    ]) {
      expect(() =>
        artifactFromChecks("platform", sha, [{ ...check, ...override }])
      ).toThrow()
    }
  })
  it("accepts the landing Firebase preview only from its exact successful deployment", () => {
    expect(
      artifactFromChecks("landing", sha, [
        {
          ...check,
          name: "Deploy Preview",
          app: { slug: "github-actions" },
          output: {
            summary: "[Preview](https://heyditto--pr-386-gaqc9wdr.web.app)",
          },
        },
      ])
    ).toEqual({ sha, url: "https://heyditto--pr-386-gaqc9wdr.web.app" })
  })
})

it("derives a main build version URL only from the trusted exact-SHA UUID field", () => {
  const versionCheck = {
    ...check,
    output: { summary: "Version ID: fe4fdf93-a197-41e5-9647-9d3618772224\n" },
  }
  expect(artifactFromChecks("platform", sha, [versionCheck])).toEqual({
    sha,
    url: "https://fe4fdf93-console-platform.omni-aura.workers.dev",
  })
  expect(() =>
    artifactFromChecks("platform", sha, [
      { ...versionCheck, app: { slug: "other" } },
    ])
  ).toThrow()
  expect(() =>
    artifactFromChecks("platform", sha, [
      { ...versionCheck, head_sha: "b".repeat(40) },
    ])
  ).toThrow()
  expect(() =>
    artifactFromChecks("platform", sha, [
      { ...versionCheck, name: "Workers Builds: console-admin" },
    ])
  ).toThrow()
})

it.each([
  "Version ID: fe4fdf93",
  "Version ID: fe4fdf93-a197-41e5-9647-9d3618772224\nVersion ID: 9c9352d2-69bc-463a-858d-2e9b314a4082",
])("rejects missing or ambiguous UUID version evidence", (summary) => {
  expect(() =>
    artifactFromChecks("platform", sha, [{ ...check, output: { summary } }])
  ).toThrow()
})

describe("unified link acknowledgement", () => {
  const artifacts = {
    app: { url: "https://ditto-app-dev--qa.web.app", sha },
    platform: {
      url: "https://abc12345-console-platform.omni-aura.workers.dev",
      sha,
    },
  }
  const manifest = () => ({
    status: "ready",
    api_url: "https://pr-2607-api.heyditto.ai",
    app_url: "https://pr-2607-app.heyditto.ai",
    services: structuredClone(artifacts),
    service_urls: {
      app: "https://pr-2607-app.heyditto.ai",
      platform: "https://pr-2607-platform.heyditto.ai",
      api: "https://pr-2607-api.heyditto.ai",
      share: "https://pr-2607-share.heyditto.ai",
    },
  })
  it("accepts exact canonical services and revisions", () => {
    expect(verifyUnifiedLink(2607, artifacts, manifest())).toBe(
      "https://pr-2607-app.heyditto.ai"
    )
  })
  it("accepts a primary rebuild with its validated companion origin", () => {
    const secondary = {
      pr: 2782,
      url: "https://ditto-app-dev--companion.web.app",
      sha,
    }
    const paired = {
      ...manifest(),
      app_url: secondary.url,
      secondary_app: secondary,
    }
    expect(verifyUnifiedLink(2607, artifacts, paired)).toBe(secondary.url)
    paired.service_urls.app = secondary.url
    expect(() => verifyUnifiedLink(2607, artifacts, paired)).toThrow(
      /revision and URL/
    )
  })
  it.each([
    { pr: 2607 },
    { pr: 0 },
    { pr: 1.5 },
    { pr: 100000000 },
    { sha: "short" },
    { url: "https://untrusted.example" },
    { url: "https://ditto-app-dev--companion.web.app.evil.example" },
    { url: "https://ditto-app-dev--companion.web.app/?redirect=evil" },
  ])("rejects invalid companion metadata %j", (override) => {
    const secondary = {
      pr: 2782,
      url: "https://ditto-app-dev--companion.web.app",
      sha,
      ...override,
    }
    expect(() =>
      verifyUnifiedLink(2607, artifacts, {
        ...manifest(),
        app_url: secondary.url,
        secondary_app: secondary,
      })
    ).toThrow(/controller/)
  })
  it("rejects an app origin that does not match the companion", () => {
    expect(() =>
      verifyUnifiedLink(2607, artifacts, {
        ...manifest(),
        secondary_app: {
          pr: 2782,
          url: "https://ditto-app-dev--companion.web.app",
          sha,
        },
      })
    ).toThrow(/controller/)
  })
  it("rejects the old controller success response", () => {
    expect(() =>
      verifyUnifiedLink(2607, artifacts, {
        status: "ready",
        api_url: manifest().api_url,
        app_url: artifacts.app.url,
      })
    ).toThrow(/controller/)
  })
  it("rejects stale revisions, mismatched routes, and extra stale services", () => {
    const stale = manifest()
    stale.services.platform.sha = "b".repeat(40)
    expect(() => verifyUnifiedLink(2607, artifacts, stale)).toThrow(/revision/)
    const wrongRoute = manifest()
    wrongRoute.service_urls.share = "https://share.heyditto.ai"
    expect(() => verifyUnifiedLink(2607, artifacts, wrongRoute)).toThrow(
      /share/
    )
    const extra = manifest()
    Object.assign(extra.services, { landing: artifacts.app })
    expect(() => verifyUnifiedLink(2607, artifacts, extra)).toThrow(
      /controller/
    )
  })
})

describe("backroom link acknowledgement", () => {
  const artifact = {
    url: "https://abc12345-backroom.omni-aura.workers.dev",
    sha,
  }
  const manifest = () => ({
    status: "ready",
    api_url: "https://br-146-api.heyditto.ai",
    app_url: "https://staging-app.heyditto.ai",
    services: { backroom: structuredClone(artifact) },
    service_urls: {
      backroom: "https://br-146-backroom.heyditto.ai",
      api: "https://br-146-api.heyditto.ai",
      share: "https://br-146-share.heyditto.ai",
      inference: "https://br-146-inference.heyditto.ai",
    },
  })
  it("accepts the exact canonical backroom service and revision", () => {
    expect(() => verifyBackroomLink(146, artifact, manifest())).not.toThrow()
  })
  it("rejects an old controller that linked nothing", () => {
    expect(() =>
      verifyBackroomLink(146, artifact, {
        status: "ready",
        api_url: manifest().api_url,
      })
    ).toThrow(/controller/)
  })
  it("rejects stale revisions, wrong routes, and an app that should not exist", () => {
    const stale = manifest()
    stale.services.backroom.sha = "b".repeat(40)
    expect(() => verifyBackroomLink(146, artifact, stale)).toThrow(/revision/)
    const wrongRoute = manifest()
    wrongRoute.service_urls.backroom = "https://backroom.heyditto.ai"
    expect(() => verifyBackroomLink(146, artifact, wrongRoute)).toThrow(
      /revision and URL/
    )
    const wrongShare = manifest()
    wrongShare.service_urls.share = "https://share.heyditto.ai"
    expect(() => verifyBackroomLink(146, artifact, wrongShare)).toThrow(/share/)
    const withApp = manifest()
    Object.assign(withApp.services, {
      app: { url: "https://ditto-app-dev--qa.web.app", sha },
    })
    expect(() => verifyBackroomLink(146, artifact, withApp)).toThrow(
      /controller/
    )
    const otherPR = manifest()
    expect(() => verifyBackroomLink(147, artifact, otherPR)).toThrow(
      /controller/
    )
  })
})
