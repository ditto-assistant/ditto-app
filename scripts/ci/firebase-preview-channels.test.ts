import { strict as assert } from "node:assert"
import { readdirSync, readFileSync } from "node:fs"
import test from "node:test"
import { FirebasePreviews, previewSites } from "./firebase-preview-channels"

function fixture(fail = false) {
  const deletes: string[] = []
  const request = (async (url: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      deletes.push(url)
      return new Response(null, { status: fail ? 403 : 204 })
    }
    if (url.includes("identitytoolkit"))
      return Response.json({
        authorizedDomains: [
          "ditto-app-dev--pr14-old.web.app",
          "ditto-v2--pr16-orphan-x7ne7cqc.web.app",
          "ditto-app-dev.web.app",
          "ditto-v2.web.app",
          "other--pr15.web.app",
        ],
      })
    if (url.includes("/sites/ditto-v2/"))
      return Response.json({
        channels: ["live", "pr12-v2-branch", "pr13-v2-only", "pr123-v2"].map(
          (id) => ({
            name: `projects/ditto-app-dev/sites/ditto-v2/channels/${id}`,
          })
        ),
      })
    return Response.json(
      url.includes("pageToken")
        ? { channels: [{ name: "sites/ditto-app-dev/channels/pr12-second" }] }
        : {
            channels: [
              "live",
              "pr12-branch",
              "pr123-other",
              "manual",
              "pr12suffix",
              "pr17-release-notes-v2.16.",
            ].map((id) => ({
              name: `projects/ditto-app-dev/sites/ditto-app-dev/channels/${id}`,
            })),
            nextPageToken: "second",
          }
    )
  }) as (url: string, init: RequestInit) => Promise<Response>
  return { client: new FirebasePreviews("test", request), deletes }
}
test("all pages, every preview site, and orphaned Auth domains contribute daily candidates", async () => {
  assert.deepEqual(
    await fixture().client.candidates(),
    [12, 13, 14, 16, 17, 123]
  )
})
test("a channel ID that keeps the branch's dots still maps to its PR", async () => {
  const f = fixture()
  await f.client.removeChannels(17)
  assert.deepEqual(f.deletes, [
    "https://firebasehosting.googleapis.com/v1beta1/sites/ditto-app-dev/channels/pr17-release-notes-v2.16.",
  ])
})
test("postmerge deletion matches exact PR boundaries on every site and preserves live/unrelated channels", async () => {
  const f = fixture()
  await f.client.removeChannels(12)
  assert.deepEqual(
    f.deletes.map((url) => url.split("/sites/").at(-1)),
    [
      "ditto-app-dev/channels/pr12-branch",
      "ditto-app-dev/channels/pr12-second",
      "ditto-v2/channels/pr12-v2-branch",
    ]
  )
})
test("a PR that only deployed to the V2 site still loses its channel", async () => {
  const f = fixture()
  await f.client.removeChannels(13)
  assert.deepEqual(f.deletes, [
    "https://firebasehosting.googleapis.com/v1beta1/sites/ditto-v2/channels/pr13-v2-only",
  ])
})
test("Firebase errors fail cleanup instead of recording success", async () => {
  await assert.rejects(fixture(true).client.removeChannels(12), /403/)
  await assert.rejects(
    new FirebasePreviews(
      "test",
      (async () => new Response(null, { status: 403 })) as (
        url: string,
        init: RequestInit
      ) => Promise<Response>
    ).candidates(),
    /403/
  )
})
test("partial or foreign inventory aborts before any deletion", async () => {
  for (const data of [
    { channels: [{ name: "sites/other/channels/pr12-x" }] },
    { channels: [], nextPageToken: "loop" },
  ]) {
    let deleted = false
    const f = new FirebasePreviews("test", (async (_url, init) => {
      if (init?.method === "DELETE") deleted = true
      return Response.json(data)
    }) as (url: string, init: RequestInit) => Promise<Response>)
    await assert.rejects(f.removeChannels(12))
    assert.equal(deleted, false)
  }
})
test("a V2 inventory naming another site aborts before deleting on any site", async () => {
  let deleted = false
  const f = new FirebasePreviews("test", (async (url, init) => {
    if (init?.method === "DELETE") deleted = true
    // The default site lists a real PR channel; the V2 listing is foreign.
    return Response.json({
      channels: [{ name: "sites/ditto-app-dev/channels/pr12-x" }],
    })
  }) as (url: string, init: RequestInit) => Promise<Response>)
  await assert.rejects(f.removeChannels(12), /scope/)
  assert.equal(deleted, false)
})
test("every Hosting site a preview can deploy to is cleaned", () => {
  const configs = readdirSync(".").filter((file) =>
    /^firebase(\.[a-z0-9-]+)?\.json$/.test(file)
  )
  assert.ok(configs.includes("firebase.json"))
  for (const file of configs) {
    const { hosting } = JSON.parse(readFileSync(file, "utf8")) as {
      hosting?: { site?: string } | { site?: string }[]
    }
    for (const entry of [hosting ?? []].flat()) {
      const site = entry.site ?? "ditto-app-dev"
      assert.ok(
        (previewSites as readonly string[]).includes(site),
        `${file} deploys previews to ${site}, which cleanup never inventories`
      )
    }
  }
  const workflow = readFileSync(
    ".github/workflows/firebase-hosting-pull-request.yml",
    "utf8"
  )
  for (const match of workflow.matchAll(
    /cp (firebase\.[a-z0-9-]+\.json) firebase\.json/g
  ))
    assert.ok(configs.includes(match[1]), `${match[1]} is missing`)
})
