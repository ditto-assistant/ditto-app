import { strict as assert } from "node:assert"
import { readdirSync, readFileSync } from "node:fs"
import test from "node:test"

// DITTOBOX_SSH_KEY reaches pull-request code, so prod-2 accepts it only as
//   restrict,command="sudo -n /usr/bin/python3 /opt/ditto/preview/previewctl.py"
// and production prod-1 does not accept it at all (infra#187,
// ansible/roles/base/files/team_keys/hosts/ditto-prod-2/deploy.pub). The host
// runs that command whatever a client asks for, so a caller that sends
// anything else would silently get the coordinator instead. These checks keep
// every caller on the one command and the one host the key is good for.
const PREVIEW_HOST = "deploy@88.99.56.60"
const FORCED_COMMAND =
  "sudo -n /usr/bin/python3 /opt/ditto/preview/previewctl.py"
const PROD_1 = "195.201.110.230"
const ENTRYPOINTS = [
  "bun scripts/manage-preview-backend.ts ",
  "bun scripts/ci/preview-cleanup.ts ",
  "python3 scripts/ci/scheduled-preview-cleanup.py ",
]

const root = new URL("../../", import.meta.url)
const read = (file: string) => readFileSync(new URL(file, root), "utf8")

function files(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(new URL(dir, root), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && keep(entry.name))
    .map((entry) =>
      (entry.parentPath + "/" + entry.name).slice(
        new URL(".", root).pathname.length
      )
    )
    .filter((file) => !file.includes("node_modules/"))
}

type Step = { run?: string; uses?: string; env?: Record<string, string> }
type Workflow = {
  env?: Record<string, string>
  jobs?: Record<string, { env?: Record<string, string>; steps?: Step[] }>
}
const holdsKey = (env?: Record<string, string>) =>
  Object.values(env ?? {}).some((value) =>
    String(value).includes("secrets.DITTOBOX_SSH_KEY")
  )

const workflows = [".github/workflows", ".depot/workflows"].flatMap((dir) =>
  files(dir, (name) => name.endsWith(".yml"))
)
const scripts = files("scripts", (name) => /\.(ts|py|sh)$/.test(name)).filter(
  (file) => !file.endsWith(".test.ts")
)

test("the key is only handed to the preview-coordinator entrypoints", () => {
  let steps = 0
  for (const file of workflows) {
    const workflow = Bun.YAML.parse(read(file)) as Workflow
    assert.ok(!holdsKey(workflow.env), file + ": key in workflow env")
    for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
      assert.ok(!holdsKey(job.env), file + " " + name + ": key in job env")
      for (const step of job.steps ?? []) {
        if (!holdsKey(step.env)) continue
        steps++
        const run = (step.run ?? "").trim()
        assert.ok(
          !step.uses && ENTRYPOINTS.some((entry) => run.startsWith(entry)),
          file + " " + name + ": key given to " + (step.uses ?? run)
        )
      }
    }
  }
  // Guard against a check that inspected nothing.
  assert.ok(steps >= 10, "found only " + steps + " key-holding steps")
})

test("every SSH caller targets prod-2 with exactly the forced command", () => {
  const callers = scripts.filter((file) => read(file).includes("deploy@"))
  assert.deepEqual(callers.sort(), [
    "scripts/ci/scheduled-preview-cleanup.py",
    "scripts/manage-preview-backend.ts",
  ])
  for (const file of callers) {
    const source = read(file)
    const targets = source.match(/deploy@[0-9.]+/g) ?? []
    assert.deepEqual(
      [...new Set(targets)],
      [PREVIEW_HOST],
      file + " targets " + targets
    )
    assert.ok(
      source.includes(JSON.stringify(FORCED_COMMAND)),
      file + " does not send " + FORCED_COMMAND
    )
  }
})

test("nothing that can hold the key points at production prod-1", () => {
  for (const file of [...scripts, ...workflows])
    assert.ok(!read(file).includes(PROD_1), file + " references prod-1")
})
