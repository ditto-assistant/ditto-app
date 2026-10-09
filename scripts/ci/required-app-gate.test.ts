import { strict as assert } from "node:assert"
import test from "node:test"
import {
  appValidationGate,
  keyboardGate,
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
  const complete: Record<string, "success" | "skipped"> = {
    ...Object.fromEntries(
      REQUIRED_APP_VALIDATIONS.map((name) => [name, "success"] as const)
    ),
    KEYBOARD: "success",
  }
  assert.equal(requiredAppGate({}), false)
  assert.equal(appValidationGate("true", "success", complete), true)
  assert.equal(appValidationGate("true", "success", complete, "false"), false)
  assert.equal(
    appValidationGate(
      "false",
      "success",
      { KEYBOARD: "skipped" },
      "true",
      "false"
    ),
    true
  )
  assert.equal(appValidationGate("false", "success", {}), false)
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

test("the iOS keyboard suite must pass when selected and skip when not", () => {
  assert.equal(keyboardGate("true", "success"), true)
  assert.equal(keyboardGate("false", "skipped"), true)
  for (const result of ["failure", "cancelled", "skipped", undefined] as const)
    assert.equal(keyboardGate("true", result), false, `true/${result}`)
  for (const result of ["success", "failure", "cancelled", undefined] as const)
    assert.equal(keyboardGate("false", result), false, `false/${result}`)
  for (const changed of [undefined, "", "unexpected"])
    assert.equal(keyboardGate(changed, "success"), false)

  const complete = {
    ...Object.fromEntries(
      REQUIRED_APP_VALIDATIONS.map((name) => [name, "success"] as const)
    ),
  }
  // Selected on its own path scope (an ios/ change): a failure still fails
  // the gate even though no other app validation was needed.
  assert.equal(
    appValidationGate(
      "false",
      "success",
      { KEYBOARD: "failure" },
      "true",
      "true"
    ),
    false
  )
  assert.equal(
    appValidationGate(
      "false",
      "success",
      { KEYBOARD: "success" },
      "true",
      "true"
    ),
    true
  )
  // An app change outside the keyboard scope skips the suite.
  assert.equal(
    appValidationGate(
      "true",
      "success",
      { ...complete, KEYBOARD: "skipped" },
      "true",
      "false"
    ),
    true
  )
  assert.equal(
    appValidationGate(
      "true",
      "success",
      { ...complete, KEYBOARD: "skipped" },
      "true",
      "true"
    ),
    false
  )
})
