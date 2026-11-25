import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  captureWebShareLaunch,
  resetWebShareLaunchForTest,
  takeWebShareLaunch,
} from "./webShareTarget"

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e"

/** The cache share-target-sw.js writes, keyed by absolute URL. */
function installCache(entries: Record<string, Response>) {
  const store = new Map(Object.entries(entries))
  const cache = {
    match: vi.fn(async (url: string) => store.get(url)?.clone()),
    keys: vi.fn(async () => [...store.keys()].map((url) => new Request(url))),
    delete: vi.fn(async (request: Request) => store.delete(request.url)),
  }
  vi.stubGlobal("caches", { open: vi.fn(async () => cache) })
  return store
}

const entry = (part: string) =>
  new URL(`/__ditto-share/${ID}/${part}`, window.location.origin).href

beforeEach(() => {
  resetWebShareLaunchForTest()
  window.history.replaceState(null, "", "/")
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("web share target launch", () => {
  it("takes the id out of the address before the app routes", () => {
    window.history.replaceState(null, "", `/?ditto_share=${ID}&keep=1`)
    captureWebShareLaunch()
    expect(window.location.search).toBe("?keep=1")
  })

  it("reads the shared fields and files, then deletes the share", async () => {
    const store = installCache({
      [entry("meta")]: new Response(
        JSON.stringify({
          id: ID,
          title: "",
          text: "https://example.com/post",
          url: "",
          files: 1,
          skippedFiles: 0,
        })
      ),
      [entry("file-0")]: new Response(new Blob(["png"]), {
        headers: {
          "Content-Type": "image/png",
          "X-Ditto-File-Name": encodeURIComponent("Screen Shot.png"),
        },
      }),
    })
    window.history.replaceState(null, "", `/?ditto_share=${ID}`)
    captureWebShareLaunch()

    const share = await takeWebShareLaunch()
    expect(share).not.toBe("failed")
    if (!share || share === "failed") throw new Error("no share")
    expect(share).toMatchObject({
      id: ID,
      source: "web",
      url: "https://example.com/post",
      text: undefined,
      skippedFiles: 0,
    })
    expect(share.files.map((file) => [file.name, file.type])).toEqual([
      ["Screen Shot.png", "image/png"],
    ])
    expect(store.size).toBe(0)
    // Handed out once.
    expect(await takeWebShareLaunch()).toBeNull()
  })

  it("reports a share the worker could not keep", async () => {
    installCache({})
    window.history.replaceState(null, "", "/?ditto_share=failed")
    captureWebShareLaunch()
    expect(await takeWebShareLaunch()).toBe("failed")
  })

  it("is a no-op for an ordinary launch", async () => {
    captureWebShareLaunch()
    expect(await takeWebShareLaunch()).toBeNull()
  })
})
