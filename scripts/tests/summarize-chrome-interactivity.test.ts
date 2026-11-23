// bun test ./scripts/tests/summarize-chrome-interactivity.test.ts
import { strict as assert } from "node:assert"
import { test } from "node:test"
import {
  maxFinite,
  parseRecords,
  requestKind,
} from "./summarize-chrome-interactivity"

const record = (run: number) =>
  JSON.stringify({ target: "base", scenario: "switch-to-personal", run })

test("parseRecords keeps every parseable record around a malformed and a truncated line", () => {
  const text = [
    record(1),
    "{not json",
    "",
    record(2),
    record(3).slice(0, 20), // an interrupted run's last, half-written line
  ].join("\n")
  const { records, skipped } = parseRecords(text, "run.jsonl")
  assert.deepEqual(
    records.map((r) => r.run),
    [1, 2]
  )
  assert.equal(skipped.length, 2)
  assert.match(skipped[0], /^run\.jsonl:2: unparseable line skipped/)
  assert.match(skipped[1], /^run\.jsonl:5: unparseable line skipped/)
})

test("maxFinite reports no maximum when there is no finite sample", () => {
  assert.equal(maxFinite([]), null)
  assert.equal(maxFinite([Number.NaN, undefined, null]), null)
})

test("maxFinite reports the largest finite sample, zero included", () => {
  assert.equal(maxFinite([Number.NaN, 12, 3]), 12)
  assert.equal(maxFinite([0]), 0)
})

test("requestKind folds ids out of a path", () => {
  assert.equal(
    requestKind("/api/v5/agents/external:inference-sim-ditto-1/draft"),
    "/api/v5/agents/:id/draft"
  )
  assert.equal(requestKind("/api/v5/links/home"), "/api/v5/links/home")
})
