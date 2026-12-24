import assert from "node:assert/strict"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

// Node runs this file in a separate process. Never contact the real store.
const itemId = "mfomnbkcgpacpknanlcfhbcofpcjjhoh"
const version = "3.323.1"
const publishedItemRevisionStatus = {
  distributionChannels: [{ crxVersion: "0.1.4" }],
}
process.argv = ["node", "fixture", fileURLToPath(import.meta.url), version]
process.env.CHROME_WEB_STORE_PUBLISHER_ID = "fixture"
process.env.CHROME_WEB_STORE_ACCESS_TOKEN = "fixture"

test("the first Unlisted review only reads store status", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith(":fetchStatus"))
    assert.equal(options.method ?? "GET", "GET")
    return Response.json({
      itemId,
      submittedItemRevisionStatus: {
        state: "PENDING_REVIEW",
        distributionChannels: [{ crxVersion: "3.323.0" }],
      },
    })
  })
  await import("./publish-chrome-extension.mjs?first-review")
  assert.equal(fetch.mock.callCount(), 1)
})

test("a draft still requires the first dashboard submission", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ itemId })
  )
  await assert.rejects(
    import("./publish-chrome-extension.mjs?draft"),
    /first Unlisted release/
  )
  assert.equal(fetch.mock.callCount(), 1)
})

test("an approved staged release stays on hold", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      itemId,
      publishedItemRevisionStatus,
      submittedItemRevisionStatus: {
        state: "STAGED",
        distributionChannels: [{ crxVersion: version }],
      },
    })
  )
  await assert.rejects(
    import("./publish-chrome-extension.mjs?staged"),
    /requires publisher attention/
  )
  assert.equal(fetch.mock.callCount(), 1)
})

test("one deadline stops an in-progress upload before publication", async (t) => {
  const deadline = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, "timeout", (ms) =>
    ms === 8 * 60_000 ? deadline.signal : timeout(ms)
  )
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith(":fetchStatus")) {
      return Response.json({ itemId, publishedItemRevisionStatus })
    }
    assert.ok(url.endsWith(":upload"))
    deadline.abort()
    assert.equal(options.signal.aborted, true)
    return Response.json({ itemId, uploadState: "IN_PROGRESS" })
  })
  await assert.rejects(import("./publish-chrome-extension.mjs?slow"), {
    name: "AbortError",
  })
  assert.equal(fetch.mock.callCount(), 2)
})
