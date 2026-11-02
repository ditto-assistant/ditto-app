import { strict as assert } from "node:assert"
import test from "node:test"

import { checkSites, findWriteSites } from "./check-feed-scroll-writers"

const SAMPLE = `
const feed = document.querySelector(".messages-scroll-view")!
feed.scrollTop = 0
box.scrollTop += 4
list?.scrollTo({ top: 0 })
grid.scrollBy({ left: 10 })
row.scrollIntoView({ block: "nearest" })
document.querySelector(".messages-scroll-view")?.scrollTo({ top: 0 })
const read = box.scrollTop
if (box.scrollTop === 0) read
`

test("finds every kind of scroll write and no reads", () => {
  const sites = findWriteSites("src/components/Example.tsx", SAMPLE)
  assert.deepEqual(
    sites.map((site) => [site.kind, site.receiver]),
    [
      ["scrollTop=", "feed"],
      ["scrollTop=", "box"],
      ["scrollTo", "list"],
      ["scrollBy", "grid"],
      ["scrollIntoView", "row"],
      ["scrollTo", 'document.querySelector(".messages-scroll-view")'],
    ]
  )
})

test("an unlisted write fails and a listed one passes", () => {
  const sites = findWriteSites(
    "src/components/Example.tsx",
    "box.scrollTop = 1"
  )
  assert.equal(checkSites(sites, []).violations.length, 1)
  const allowed = [
    {
      file: "src/components/Example.tsx",
      kind: "scrollTop=" as const,
      receiver: "box",
      reason: "fixture",
    },
  ]
  const result = checkSites(sites, allowed)
  assert.equal(result.violations.length, 0)
  assert.equal(result.stale.length, 0)
})

test("a listed writer that no longer exists is reported stale", () => {
  const result = checkSites(
    [],
    [
      {
        file: "src/components/Gone.tsx",
        kind: "scrollTo",
        receiver: "gone",
        reason: "fixture",
      },
    ]
  )
  assert.equal(result.stale.length, 1)
})

test("scrollIntoView in a feed-row file cannot be allowlisted", () => {
  const file = "src/components/chat-message/Row.tsx"
  const sites = findWriteSites(file, "row.scrollIntoView()")
  const result = checkSites(sites, [
    { file, kind: "scrollIntoView", receiver: "row", reason: "fixture" },
  ])
  assert.equal(result.violations.length, 1)
  assert.match(result.violations[0].rule, /feed-row file/)
})

test("a write naming the feed selector fails even when listed", () => {
  const file = "src/components/Example.tsx"
  const receiver = 'document.querySelector(".messages-scroll-view")'
  const sites = findWriteSites(file, `${receiver}!.scrollTop = 0`)
  const result = checkSites(sites, [
    { file, kind: "scrollTop=", receiver: `${receiver}!`, reason: "fixture" },
  ])
  assert.equal(result.violations.length, 1)
})

test("the controller itself is the owner and needs no entry", () => {
  const sites = findWriteSites(
    "src/lib/chat/scrollController.ts",
    "element.scrollTop = top"
  )
  assert.equal(checkSites(sites, []).violations.length, 0)
})

test("focus() in a feed-row file must pass preventScroll", () => {
  const file = "src/components/chat-message/Row.tsx"
  const sites = findWriteSites(
    file,
    [
      "status.focus()",
      "field?.focus({ preventScroll: false })",
      "other.focus({ preventScroll: true })",
      "both.focus({ focusVisible: true, preventScroll: true })",
    ].join("\n")
  )
  assert.deepEqual(
    sites.map((site) => [site.kind, site.receiver]),
    [
      ["focus", "status"],
      ["focus", "field"],
    ]
  )
  const result = checkSites(sites, [
    { file, kind: "focus", receiver: "status", reason: "fixture" },
  ])
  assert.equal(result.violations.length, 2)
  assert.match(result.violations[0].rule, /preventScroll/)
})

test("focus() outside the feed is not a feed write", () => {
  const sites = findWriteSites("src/components/Example.tsx", "status.focus()")
  assert.equal(sites.length, 0)
})
