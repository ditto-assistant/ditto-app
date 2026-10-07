import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"

for (const provider of [".github", ".depot"]) {
  test(`${provider} share QA uses the controller-validated app origin`, () => {
    const workflow = Bun.YAML.parse(
      readFileSync(
        new URL(
          `../../${provider}/workflows/firebase-hosting-pull-request.yml`,
          import.meta.url
        ),
        "utf8"
      )
    ) as {
      jobs: Record<
        string,
        {
          steps: Array<{
            id?: string
            run?: string
            env?: Record<string, string>
          }>
        }
      >
    }
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? [])
    const link = steps.find((step) => step.id === "unified_link")
    assert.equal(link?.run, "bun scripts/manage-preview-backend.ts link")
    const qa = steps.find(
      (step) => step.run === "bun scripts/tests/unified-preview-smoke.ts"
    )
    assert.equal(
      qa?.env?.PREVIEW_LINKED_APP_URL,
      "${{ steps.unified_link.outputs.linked_app_url }}"
    )
  })
}
