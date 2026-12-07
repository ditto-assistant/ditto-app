import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { parse } from "yaml"

const workflow = parse(
  readFileSync(
    new URL("../../.github/workflows/cla.yml", import.meta.url),
    "utf8"
  )
)
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor

test("the scheduled CLA check finds unchecked heads across pages", async () => {
  assert.equal(Object.hasOwn(workflow.on, "pull_request_target"), false)
  assert.ok(workflow.on.schedule.length > 0)
  const discovery = workflow.jobs["find-unchecked-prs"]
  assert.equal(discovery["timeout-minutes"], 5)
  const { script, "result-encoding": encoding } = discovery.steps[0].with
  assert.equal(encoding, "json")
  const cursors = []
  const pull = (number, context) => ({
    number,
    commits: { nodes: [{ commit: { status: { context } } }] },
  })
  const github = {
    async graphql(query, { cursor }) {
      assert.match(query, /states: OPEN, baseRefName: "main"/)
      assert.match(query, /creator \{ \.\.\. on Bot \{ databaseId \} \}/)
      cursors.push(cursor)
      const nodes = cursor
        ? [pull(4, { creator: { databaseId: 21 } })]
        : [pull(1, { creator: { databaseId: 41898282 } }), pull(2, null)]
      return {
        repository: {
          pullRequests: {
            nodes,
            pageInfo: { hasNextPage: !cursor, endCursor: "next" },
          },
        },
      }
    },
  }

  const run = new AsyncFunction("github", "context", script)
  assert.deepEqual(await run(github, { repo: {} }), [2, 4])
  assert.deepEqual(cursors, [null, "next"])
})

test("the shared CLA check requires the current PR author's signature on fork PRs", async () => {
  const evaluator = workflow.jobs["update-cla-status"]
  assert.equal(evaluator["timeout-minutes"], 5)
  const script = evaluator.steps[0].with.script
  const run = new AsyncFunction("github", "context", "process", script)
  const pull = {
    state: "open",
    base: {
      ref: "main",
      repo: { html_url: "https://github.com/ditto-assistant/ditto-app" },
    },
    head: { sha: "current-head" },
    user: { id: 42, type: "User" },
    author_association: "NONE",
  }
  const states = []
  const statement = "I agree to the Ditto Contributor License Agreement (v1)."
  for (const signer of [7, 42]) {
    const github = {
      rest: {
        pulls: {
          async get({ pull_number }) {
            assert.equal(pull_number, 12)
            return { data: pull }
          },
        },
        issues: {},
        repos: {
          async createCommitStatus({ sha, context, state }) {
            assert.equal(sha, "current-head")
            assert.equal(context, "cla/accepted")
            states.push(state)
          },
        },
      },
      paginate: {
        async *iterator() {
          yield { data: [{ user: { id: signer }, body: statement }] }
        },
      },
    }
    await run(github, { repo: {} }, { env: { CLA_PULL_NUMBER: "12" } })
  }
  assert.deepEqual(states, ["failure", "success"])
})
