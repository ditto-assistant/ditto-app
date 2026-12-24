// node --test scripts/video-studio/dry-run.node-test.cjs
const test = require("node:test")
const assert = require("node:assert/strict")
const {
  createStepQueue,
  createStepRunner,
  saveResults,
  substitute,
} = require("./dry-run.cjs")

test("a placeholder with no value fails instead of passing through", () => {
  assert.deepEqual(substitute({ simId: "${simId}" }, { simId: "sim_1" }), {
    simId: "sim_1",
  })
  assert.equal(substitute("at ${simId}/x", { simId: "sim_1" }), "at sim_1/x")
  assert.throws(
    () => substitute({ simId: "${simId}" }, {}),
    /"\$\{simId\}", which has no value/
  )
  assert.throws(
    () => substitute(["route ${simld}"], { simId: "sim_1" }),
    /"\$\{simld\}"/
  )
  assert.throws(
    () => substitute({ a: { b: "${x}" } }, { x: undefined }),
    /"\$\{x\}"/
  )
})

test("saving a result field that is missing fails the step", () => {
  const vars = {}
  saveResults(
    { tool: "video_sim_snapshot", save: { shot: "screenshot" } },
    { isError: false, structured: { screenshot: "/tmp/a.jpg" } },
    vars
  )
  assert.equal(vars.shot, "/tmp/a.jpg")
  assert.throws(
    () =>
      saveResults(
        { tool: "video_sim_snapshot", save: { tree: "a11y" } },
        { isError: false, structured: { a11yTree: "" } },
        vars
      ),
    /video_sim_snapshot result has no "a11y" to save as "tree"/
  )
  assert.equal(Object.hasOwn(vars, "tree"), false)
  // A failed step saves nothing (and does not throw for it).
  saveResults(
    { tool: "video_sim_start", save: { url: "url" } },
    { isError: true, structured: { code: "x" } },
    vars
  )
  assert.equal(vars.simId, undefined)
  saveResults(
    { tool: "video_sim_start" },
    { isError: false, structured: { simId: "sim_2" } },
    vars
  )
  assert.equal(vars.simId, "sim_2")
})

test("hold-mode steps run one at a time and see earlier saves", async () => {
  const vars = {}
  const order = []
  let release
  const gate = new Promise((resolve) => (release = resolve))
  const run = async (step) => {
    order.push(`start:${step.tool}`)
    const args = substitute(step.args || {}, vars)
    if (step.tool === "video_sim_start") await gate
    order.push(`end:${step.tool}`)
    const view = {
      isError: false,
      structured: step.tool === "video_sim_start" ? { simId: "sim_9" } : args,
    }
    saveResults(step, view, vars)
    return view
  }
  const queue = createStepQueue(run)
  const start = queue({ tool: "video_sim_start", args: {} })
  const snap = queue({
    tool: "video_sim_snapshot",
    args: { simId: "${simId}" },
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ["start:video_sim_start"])
  release()
  await start
  assert.deepEqual((await snap).structured, { simId: "sim_9" })
  // A failed step does not wedge the queue.
  const bad = queue({ tool: "video_x", args: { a: "${missing}" } })
  await assert.rejects(bad, /missing/)
  assert.equal((await queue({ tool: "video_y", args: {} })).isError, false)
})

test("a hold-mode step that throws in substitute or saveResults fails the run", async () => {
  let failed = 0
  const vars = {}
  const run = createStepRunner(
    async (step, args) => ({ isError: false, structured: args }),
    vars,
    () => failed++
  )
  const queue = createStepQueue(run)
  await assert.rejects(
    queue({ tool: "video_sim_snapshot", args: { simId: "${simId}" } }),
    /simId/
  )
  assert.equal(failed, 1)
  await assert.rejects(
    queue({ tool: "video_sim_snapshot", args: {}, save: { shot: "nope" } }),
    /no "nope"/
  )
  assert.equal(failed, 2)
  await queue({ tool: "video_sim_snapshot", args: { a: 1 } })
  assert.equal(failed, 2)
})
