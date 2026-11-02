import { strict as assert } from "node:assert"
import test from "node:test"
import {
  artifactFromChecks,
  type BuildCheck,
  loadBuildChecks,
} from "../preview-services"

test("resolves an exact Workers artifact after more than 100 newer checks", async () => {
  const sha = "a".repeat(40)
  const pages: number[] = []
  const firstPage: BuildCheck[] = Array.from({ length: 100 }, (_, i) => ({
    name: `GitHub job ${i}`,
    head_sha: sha,
    conclusion: "success",
  }))
  const checks = await loadBuildChecks(async (page) => {
    pages.push(page)
    return {
      check_runs:
        page === 1
          ? firstPage
          : [
              {
                name: "Workers Builds: console-admin",
                head_sha: sha,
                conclusion: "success",
                app: { slug: "cloudflare-workers-and-pages" },
                output: {
                  summary: "Version ID: 12345678-abcd-abcd-abcd-123456789abc\n",
                },
              },
            ],
    }
  })
  assert.deepEqual(pages, [1, 2])
  assert.throws(
    () => artifactFromChecks("admin", sha, firstPage),
    /no successful/
  )
  assert.deepEqual(artifactFromChecks("admin", sha, checks), {
    sha,
    url: "https://12345678-console-admin.omni-aura.workers.dev",
  })
})

test("a later-page lookup failure cannot silently use an incomplete check set", async () => {
  await assert.rejects(
    loadBuildChecks(async (page) => {
      if (page === 2) throw new Error("GitHub unavailable")
      return {
        check_runs: Array.from({ length: 100 }, () => ({
          name: "check",
          head_sha: "a".repeat(40),
          conclusion: "success",
        })),
      }
    }),
    /GitHub unavailable/
  )
})
