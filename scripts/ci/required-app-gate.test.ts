import { strict as assert } from "node:assert"
import test from "node:test"
import {
  appValidationGate,
  maySkipAppValidation,
  REQUIRED_APP_VALIDATIONS,
  requiredAppGate,
} from "./required-app-gate"

test("requires every app validation to succeed", () => {
  const complete = Object.fromEntries(
    REQUIRED_APP_VALIDATIONS.map((name) => [name, "success"] as const)
  )
  assert.equal(requiredAppGate(complete), true)
  for (const value of ["failure", "cancelled", "skipped", undefined] as const)
    assert.equal(requiredAppGate({ ...complete, TEST: value }), false)
  assert.equal(
    requiredAppGate({ ...complete, FRIEND_SEARCH_LAYOUT: undefined }),
    false
  )
  assert.equal(requiredAppGate({ ...complete, SCROLL: undefined }), false)
  const toolingOnly = {
    ...complete,
    SCROLL: "skipped" as const,
    STABILITY: "skipped" as const,
    CONTRACTS: "skipped" as const,
  }
  assert.equal(requiredAppGate(toolingOnly, "false"), true)
  assert.equal(requiredAppGate(toolingOnly, "true"), false)
  assert.equal(
    requiredAppGate({ ...toolingOnly, TEST: "skipped" }, "false"),
    false
  )
  assert.equal(
    requiredAppGate({ ...toolingOnly, SCROLL: "failure" }, "false"),
    false
  )
  assert.equal(requiredAppGate(toolingOnly, undefined), false)
})

test("skips app validation only after a successful no-app-change result", () => {
  assert.equal(maySkipAppValidation("false", "success"), true)
  for (const [changed, result] of [
    ["true", "success"],
    [undefined, "success"],
    ["false", "failure"],
    ["false", "cancelled"],
    ["false", undefined],
  ] as const)
    assert.equal(maySkipAppValidation(changed, result), false)
})

test("change detection and every required result must be explicit", () => {
  const complete = Object.fromEntries(
    REQUIRED_APP_VALIDATIONS.map((name) => [name, "success"] as const)
  )
  assert.equal(requiredAppGate({}), false)
  assert.equal(appValidationGate("true", "success", complete), true)
  assert.equal(appValidationGate("true", "success", complete, "false"), false)
  assert.equal(appValidationGate("false", "success", {}), true)
  for (const changes of [
    "failure",
    "cancelled",
    "skipped",
    undefined,
  ] as const) {
    assert.equal(appValidationGate("true", changes, complete), false)
    assert.equal(appValidationGate("false", changes, complete), false)
  }
  for (const changed of [undefined, "", "unexpected"])
    assert.equal(appValidationGate(changed, "success", complete), false)
  for (const name of REQUIRED_APP_VALIDATIONS) {
    const missing = { ...complete }
    delete missing[name]
    assert.equal(appValidationGate("true", "success", missing), false)
  }
})
