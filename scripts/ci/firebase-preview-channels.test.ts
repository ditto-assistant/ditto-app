import { strict as assert } from "node:assert"
import test from "node:test"
import { FirebasePreviews } from "./firebase-preview-channels"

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
          "ditto-app-dev.web.app",
          "other--pr15.web.app",
        ],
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
            ].map((id) => ({
              name: `projects/ditto-app-dev/sites/ditto-app-dev/channels/${id}`,
            })),
            nextPageToken: "second",
          }
    )
  }) as (url: string, init: RequestInit) => Promise<Response>
  return { client: new FirebasePreviews("test", request), deletes }
}
test("all pages and orphaned Auth domains contribute daily candidates", async () => {
  assert.deepEqual(await fixture().client.candidates(), [12, 14, 123])
})
test("postmerge deletion matches exact PR boundaries and preserves live/unrelated channels", async () => {
  const f = fixture()
  await f.client.removeChannels(12)
  assert.deepEqual(
    f.deletes.map((url) => url.split("/").at(-1)),
    ["pr12-branch", "pr12-second"]
  )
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
