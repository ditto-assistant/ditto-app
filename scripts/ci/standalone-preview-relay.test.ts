import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import test from "node:test"

const read = (provider: string, kind: string) =>
  Bun.YAML.parse(
    readFileSync(
      new URL(
        `../../.${provider}/workflows/${kind}-preview.yml`,
        import.meta.url
      ),
      "utf8"
    )
  ) as any

async function forward(kind: string, env: Record<string, string>) {
  const workflow = read("github", kind)
  const calls: unknown[] = []
  const action = new Function(
    "github",
    "context",
    "core",
    "process",
    `return (async () => { ${workflow.jobs.relay.steps[0].with.script} })()`
  )
  await action(
    {
      rest: {
        repos: {
          createDispatchEvent: async (request: unknown) => calls.push(request),
        },
      },
    },
    { repo: { owner: "ditto-assistant", repo: "ditto-app" } },
    {
      summary: {
        addRaw() {
          return this
        },
        async write() {},
      },
    },
    { env }
  )
  return calls
}

for (const kind of ["backend", "backroom"]) {
  const env = {
    PREVIEW_ACTION: "deploy",
    BACKEND_PR: "123",
    BACKROOM_PR: "456",
    BACKEND_BRANCH: "codex/preview-qa",
    BACKEND_SHA: "a".repeat(40),
    BACKROOM_SHA: "b".repeat(40),
  }
  test(`${kind}: executes the relay and preserves the exact deployment selection`, async () => {
    const payload =
      kind === "backend"
        ? {
            action: "deploy",
            backend_pr: "123",
            branch: env.BACKEND_BRANCH,
            sha: env.BACKEND_SHA,
          }
        : {
            action: "deploy",
            backroom_pr: "456",
            backroom_sha: env.BACKROOM_SHA,
            backend_branch: env.BACKEND_BRANCH,
            backend_sha: env.BACKEND_SHA,
          }
    assert.deepEqual(await forward(kind, env), [
      {
        owner: "ditto-assistant",
        repo: "ditto-app",
        event_type: `${kind}-preview-depot`,
        client_payload: payload,
      },
    ])
  })
  test(`${kind}: preserves the existing abbreviated backend commit contract`, async () => {
    for (const length of [7, 39, 40]) {
      const sha = "a".repeat(length)
      const calls = (await forward(kind, { ...env, BACKEND_SHA: sha })) as any[]
      assert.equal(calls.length, 1)
      assert.equal(
        calls[0].client_payload[kind === "backend" ? "sha" : "backend_sha"],
        sha
      )
    }
    for (const length of [6, 41])
      await assert.rejects(
        forward(kind, { ...env, BACKEND_SHA: "a".repeat(length) })
      )
  })
  test(`${kind}: a closed PR can retire its lane without a build selection`, async () => {
    const calls = (await forward(kind, {
      PREVIEW_ACTION: "destroy",
      [`${kind.toUpperCase()}_PR`]: "42",
    })) as any[]
    assert.equal(calls.length, 1)
    assert.equal(calls[0].client_payload.action, "destroy")
    assert.equal(calls[0].client_payload[`${kind}_pr`], "42")
  })
  test(`${kind}: destroy ignores malformed optional build selectors`, async () => {
    const calls = (await forward(kind, {
      PREVIEW_ACTION: "destroy",
      [`${kind.toUpperCase()}_PR`]: "42",
      BACKEND_SHA: "not-a-commit\nforged-output=unsafe",
      BACKROOM_SHA: "also-not-a-commit\nforged-output=unsafe",
      BACKEND_BRANCH: "ignored\nbranch=unsafe",
    })) as any[]
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].client_payload, {
      action: "destroy",
      [`${kind}_pr`]: "42",
    })
  })
  test(`${kind}: non-main dispatch fails without relay permissions`, () => {
    const reject = read("github", kind).jobs["reject-non-main"]
    assert.equal(reject.if, "github.ref != 'refs/heads/main'")
    assert.deepEqual(reject.permissions, {})
    assert.equal(reject.steps.length, 1)
    const result = spawnSync("bash", ["-c", reject.steps[0].run], {
      encoding: "utf8",
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /from main; no request was forwarded/)
  })
  test(`${kind}: rejects invalid actions, ids and commit ids before dispatch`, async () => {
    for (const value of ["", "delete", "deploy\ndestroy"])
      await assert.rejects(forward(kind, { ...env, PREVIEW_ACTION: value }))
    for (const value of ["0", "-1", "1\n2", "x", "1;echo unsafe"])
      await assert.rejects(
        forward(kind, { ...env, [`${kind.toUpperCase()}_PR`]: value })
      )
    await assert.rejects(forward(kind, { ...env, BACKEND_SHA: "not-a-commit" }))
    if (kind === "backend")
      await assert.rejects(forward(kind, { ...env, BACKEND_BRANCH: "" }))
    else await assert.rejects(forward(kind, { ...env, BACKROOM_SHA: "bad" }))
  })
  test(`${kind}: one ingress forwards to one Depot listener without checking out code`, () => {
    const relay = read("github", kind)
    const depot = read("depot", kind)
    assert.deepEqual(relay.on.repository_dispatch.types, [`${kind}-preview`])
    assert.deepEqual(depot.on.repository_dispatch.types, [
      `${kind}-preview-depot`,
    ])
    assert.equal(depot.on.workflow_dispatch, undefined)
    assert.equal(relay.jobs.relay.if, "github.ref == 'refs/heads/main'")
    assert.deepEqual(relay.permissions, {})
    assert.deepEqual(relay.jobs.relay.permissions, { contents: "write" })
    assert.equal(relay.jobs.relay.steps.length, 1)
    assert.match(relay.jobs.relay.steps[0].uses, /^actions\/github-script@/)
    assert.equal(JSON.stringify(relay).includes("secrets."), false)
    assert.ok(
      depot.concurrency.group.includes("github.event.pull_request.number")
    )
    assert.ok(depot.concurrency.group.includes("test-{0}"))
    assert.ok(
      depot.concurrency.group.includes(`github.event.client_payload.${kind}_pr`)
    )
    assert.equal(depot.jobs.preview["runs-on"], "depot-ubuntu-24.04")
    assert.equal(depot.jobs.preview["timeout-minutes"], 90)
    const steps = depot.jobs.preview.steps
    assert.equal(steps[0].with["persist-credentials"], false)
    const route = steps.findIndex((step: any) =>
      step.run?.includes("install-preview-transport.py")
    )
    const deploy = steps.findIndex((step: any) =>
      step.run?.includes("manage-preview-backend.ts deploy")
    )
    assert.ok(route >= 0 && route < deploy)
    assert.ok(
      steps.some((step: any) =>
        step.run?.includes("manage-preview-backend.ts destroy")
      )
    )
    if (kind === "backroom")
      assert.ok(
        steps.some(
          (step: any) =>
            step.run === "bunx playwright install --with-deps chromium"
        )
      )
  })
}
