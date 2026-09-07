import { describe, expect, it } from "vitest"
import {
  artifactFromChecks,
  type BuildCheck,
  parseServiceSelection,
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
