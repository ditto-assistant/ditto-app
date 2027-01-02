import { expect, test } from "bun:test"

const root = new URL("../../", import.meta.url)
const read = (path: string) => Bun.file(new URL(path, root)).text()

const queue = Bun.TOML.parse(await read(".ditto/merge-queue.toml")) as {
  merge_queue: {
    required_checks: string[]
    after: { check: string; paths: string[] }[]
  }
}

test("the merge queue follows the web deploy for the same paths that start it", async () => {
  const deploy = Bun.YAML.parse(
    await read(".github/workflows/firebase-hosting-merge.yml")
  ) as {
    on: { push: { paths: string[] } }
    jobs: Record<string, unknown>
  }
  const [step] = queue.merge_queue.after
  expect(Object.keys(deploy.jobs)).toContain(step.check)
  expect(step.paths).toEqual(deploy.on.push.paths)
})

test("the merge queue requires a check that runs on every pull request", async () => {
  const gate = Bun.YAML.parse(await read(".github/workflows/ci-fast.yml")) as {
    on: { pull_request: null }
    jobs: Record<string, unknown>
  }
  expect(Object.keys(gate.jobs)).toEqual(queue.merge_queue.required_checks)
  // A filter here would leave some pull requests without the check.
  expect(gate.on.pull_request).toBeNull()
})
