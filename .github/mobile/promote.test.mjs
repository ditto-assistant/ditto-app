import { test } from "node:test"
import assert from "node:assert/strict"
import { apple, code, play } from "./promote.mjs"

const version = "3.354.5"
test("uses the release version mapping and refuses ambiguous inputs", () => {
  assert.equal(code(version), 3354005)
  for (const input of ["3.1.1000", "v1.2.3", "1.2.3-beta", ""])
    assert.throws(() => code(input))
})

function google({
  state = "PUBLISHED",
  current = "3351001",
  internal = "3354005",
  status = "completed",
  fail = false,
} = {}) {
  const writes = []
  const call = async (path, method = "GET", body) => {
    if (method !== "GET") writes.push({ path, method, body })
    if (path.endsWith("/releases"))
      return {
        releases: [
          { releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_" + state },
        ],
      }
    if (path === "/edits") return { id: "42" }
    if (method === "GET")
      return {
        releases: [
          {
            status,
            versionCodes: [path.endsWith("/internal") ? internal : current],
          },
        ],
      }
    if (fail && path.includes(":validate")) throw Error("validation")
  }
  return { writes, call }
}
test("Play submits the exact tested bundle without restarting active review", async () => {
  const { writes, call } = google()
  await play(call, version, true)
  assert.deepEqual(
    writes.map((w) => w.path),
    [
      "/edits",
      "/edits/42/tracks/production",
      "/edits/42:validate",
      "/edits/42:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW",
    ]
  )
  const [release] = writes[1].body.releases
  assert.deepEqual(release.versionCodes, ["3354005"])
  assert.equal(release.status, "completed")
})
test("Play holds pending releases before opening an edit", async () => {
  for (const state of [
    "DRAFT",
    "NOT_APPROVED",
    "NOT_SENT_FOR_REVIEW",
    "IN_REVIEW",
    "APPROVED_NOT_PUBLISHED",
    "UNSPECIFIED",
  ]) {
    const { call, writes } = google({ state })
    assert.match(await play(call, version, true), /Hold/)
    assert.equal(writes.length, 0)
  }
})
test("Play cleans up uncommitted edits and never downgrades", async () => {
  for (const config of [
    { current: "3354005" },
    { current: "3354006" },
    { preview: true },
    { status: "halted" },
    { internal: "3354006" },
    { fail: true },
  ]) {
    const { call, writes } = google(config)
    const result = play(call, version, !config.preview)
    if (config.status || config.internal || config.fail)
      await assert.rejects(result)
    else await result
    assert.equal(writes.at(-1).method, "DELETE")
    assert(!writes.some((w) => w.path.includes(":commit")))
  }
})

function asc({
  busy = false,
  draft = false,
  extra = false,
  build = "3354005",
  live = "3.351.1",
} = {}) {
  const writes = []
  const call = async (path, method = "GET", body) => {
    if (method !== "GET") {
      writes.push(body.data)
      return { data: { id: "new-" + body.data.type } }
    }
    if (path.includes("=READY_FOR_DISTRIBUTION"))
      return { data: [{ attributes: { versionString: live } }] }
    if (path.includes("/apps/"))
      return {
        data: (path.includes("reviewSubmissions") ? busy : draft) ? [{}] : [],
      }
    if (path.startsWith("/builds?"))
      return { data: [{ id: "ipa", attributes: { version: build } }] }
    if (path.endsWith("Localizations"))
      return { data: [{ id: "us", attributes: { locale: "en-US" } }] }
    if (path.includes("/items"))
      return {
        data: [
          {
            relationships: {
              appStoreVersion: { data: { id: "new-appStoreVersions" } },
            },
          },
          ...(extra ? [{}] : []),
        ],
      }
    throw Error(path)
  }
  return { writes, call }
}
test("Apple leaves other reviews, drafts, current versions and previews untouched", async () => {
  for (const config of [
    { busy: true },
    { draft: true },
    { live: version },
    { preview: true },
    { build: "3354004" },
  ]) {
    const { writes, call } = asc(config)
    const result = apple(call, version, !config.preview)
    if (config.build) await assert.rejects(result)
    else await result
    assert.equal(writes.length, 0)
  }
})
test("Apple only submits the tested build for automatic release", async () => {
  const { writes, call } = asc()
  await apple(call, version, true)
  assert.equal(writes[0].attributes.versionString, version)
  assert.equal(writes[0].attributes.releaseType, "AFTER_APPROVAL")
  assert.equal(writes[0].relationships.build.data.id, "ipa")
  assert.equal(writes.at(-1).attributes.submitted, true)
})
test("Apple refuses a changed submission", async () => {
  const { writes, call } = asc({ extra: true })
  await assert.rejects(apple(call, version, true), /contents changed/)
  assert(!writes.some((w) => w.attributes?.submitted))
})
