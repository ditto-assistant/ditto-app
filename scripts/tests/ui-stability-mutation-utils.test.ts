import { strict as assert } from "node:assert"
import { test } from "node:test"
import {
  detectedMutation,
  replaceExactlyOnce,
  type TestReport,
} from "./ui-stability-mutation-utils"

const report = (status = "failed", name = "retains draft"): TestReport => ({
  numRuntimeErrorTestSuites: 0,
  numFailedTests: status === "failed" ? 1 : 0,
  numPassedTests: status === "passed" ? 1 : 0,
  testResults: [{ assertionResults: [{ fullName: name, status }] }],
})
test("requires the intended regression assertion to fail", () => {
  assert.equal(detectedMutation(report(), "retains draft"), true)
  assert.equal(detectedMutation(report("passed"), "retains draft"), false)
  assert.equal(detectedMutation(report("skipped"), "retains draft"), false)
  assert.equal(
    detectedMutation(report("failed", "unrelated"), "retains draft"),
    false
  )
  assert.equal(
    detectedMutation(
      { ...report(), numRuntimeErrorTestSuites: 1 },
      "retains draft"
    ),
    false
  )
  assert.equal(
    detectedMutation({ ...report(), testResults: [] }, "retains draft"),
    false
  )
})
test("mutation anchors fail closed when source drifts", () => {
  assert.equal(replaceExactlyOnce("before", "before", "after"), "after")
  for (const source of ["missing", "before before"]) {
    assert.throws(() => replaceExactlyOnce(source, "before", "after"))
  }
})
