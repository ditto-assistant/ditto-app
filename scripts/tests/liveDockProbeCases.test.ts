import { strict as assert } from "node:assert"
import { test } from "node:test"
import { caseIdFor, liveDockCases } from "./liveDockProbeCases"

test("every live-dock probe case has its own id", () => {
  const ids = liveDockCases.map(caseIdFor)
  assert.equal(new Set(ids).size, ids.length)
})

test("a reduced-motion case is never reported as its plain sibling", () => {
  const reduced = liveDockCases.find((c) => c.reducedMotion)
  assert.ok(reduced)
  assert.equal(caseIdFor(reduced), "375-dark-reduced-motion")
  assert.equal(
    caseIdFor({ ...reduced, reducedMotion: false } as never),
    "375-dark"
  )
})
