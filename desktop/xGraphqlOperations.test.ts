import { describe, expect, it, vi } from "vitest"
import {
  extractXGraphqlOperationIds,
  PINNED_X_GRAPHQL_OPERATION_IDS,
  resolveXGraphqlOperationIds,
  X_WEB_BUNDLE_BASE_URL,
  X_RESOLUTION_REUSE_MS,
  X_WEB_LANDING_URL,
  XGraphqlOperationIds,
  XGraphqlOperationResolutionError,
} from "./xGraphqlOperations"

const def = (id: string, name: string, kind = "mutation") =>
  `params:{id:\`${id}\`,metadata:{},name:\`${name}\`,operationKind:\`${kind}\`,text:null}`

// Same shape as x.com's x-web bundle on 2026-12-10: the landing page loads an
// entry script, which imports `./assets/<chunk>.js`; chunks import
// `./<chunk>.js` and list preloads as `"assets/<chunk>.js"`.
const SITE: Record<string, string> = {
  [X_WEB_LANDING_URL]:
    '<script type="module" src="https://abs.twimg.com/x-web/x-web/entry-client-logged-out-AbC123.js"></script>',
  [`${X_WEB_BUNDLE_BASE_URL}entry-client-logged-out-AbC123.js`]:
    'import("./assets/Index_01.js");import"./assets/Viewer_01.js"',
  [`${X_WEB_BUNDLE_BASE_URL}assets/Viewer_01.js`]: def(
    "HcYiSYyoBzhBjXZILa031w",
    "viewerQuery",
    "query"
  ),
  [`${X_WEB_BUNDLE_BASE_URL}assets/Index_01.js`]:
    'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/Composer_1.js","assets/Retweet_1.js","assets/Gone_0001.js"])))',
  [`${X_WEB_BUNDLE_BASE_URL}assets/Composer_1.js`]: `${def("NewCreateTweetId000001", "CreateTweet")};${def("NewNoteTweetId00000001", "createTweetNoteTweetMutation")}`,
  [`${X_WEB_BUNDLE_BASE_URL}assets/Retweet_1.js`]: `import{a}from"./Composer_1.js";${def("NewCreateRetweetId0001", "CreateRetweet")}`,
}

function siteFetch(site: Record<string, string>) {
  return vi.fn(async (input: string, init?: RequestInit) => {
    // Never a cookie or credential on public bundle requests.
    expect(init?.credentials).toBe("omit")
    expect(new Headers(init?.headers).has("cookie")).toBe(false)
    const body = site[input]
    return body === undefined
      ? new Response("missing", { status: 404 })
      : new Response(body, { status: 200 })
  })
}

describe("x.com persisted GraphQL operation ids", () => {
  it("extracts operation definitions from a bundle file", () => {
    expect(
      extractXGraphqlOperationIds(
        `${def("r2zHGqOuTq7pBQryDaETVA", "CreateTweet")}xx${def("HcYiSYyoBzhBjXZILa031w", "viewerQuery", "query")}`
      )
    ).toEqual(
      new Map([
        ["CreateTweet", "r2zHGqOuTq7pBQryDaETVA"],
        ["viewerQuery", "HcYiSYyoBzhBjXZILa031w"],
      ])
    )
  })

  it("walks the public bundle from the landing page to the current ids, skipping missing chunks", async () => {
    const fetchImpl = siteFetch(SITE)
    const ids = await resolveXGraphqlOperationIds(
      ["CreateTweet", "createTweetNoteTweetMutation", "CreateRetweet"],
      { fetchImpl }
    )
    expect(ids).toEqual({
      CreateTweet: "NewCreateTweetId000001",
      createTweetNoteTweetMutation: "NewNoteTweetId00000001",
      CreateRetweet: "NewCreateRetweetId0001",
    })
    for (const [url] of fetchImpl.mock.calls) {
      expect(
        url === X_WEB_LANDING_URL || url.startsWith(X_WEB_BUNDLE_BASE_URL)
      ).toBe(true)
    }
  })

  it("fails when the bundle does not define an operation or exceeds the file budget", async () => {
    const withoutRetweet = { ...SITE }
    delete withoutRetweet[`${X_WEB_BUNDLE_BASE_URL}assets/Retweet_1.js`]
    await expect(
      resolveXGraphqlOperationIds(["CreateRetweet"], {
        fetchImpl: siteFetch(withoutRetweet),
      })
    ).rejects.toThrow(/did not define CreateRetweet/)
    await expect(
      resolveXGraphqlOperationIds(["CreateRetweet"], {
        fetchImpl: siteFetch(SITE),
        maxFiles: 2,
      })
    ).rejects.toThrow(/exceeded 2 files/)
    await expect(
      resolveXGraphqlOperationIds(["CreateTweet"], {
        fetchImpl: siteFetch({ [X_WEB_LANDING_URL]: "<html></html>" }),
      })
    ).rejects.toThrow(/no x-web entry script/)
    // A missing landing page is a hard failure, never a skippable chunk.
    const landingGone = await resolveXGraphqlOperationIds(["CreateTweet"], {
      fetchImpl: siteFetch({}),
    }).catch((error: unknown) => error)
    expect(landingGone).toBeInstanceOf(XGraphqlOperationResolutionError)
    expect((landingGone as XGraphqlOperationResolutionError).message).toMatch(
      /landing page failed.*HTTP 404/
    )
    expect(
      (landingGone as XGraphqlOperationResolutionError).skippableChunk
    ).toBe(false)
  })

  it("keeps the ids it found when another requested id is missing", async () => {
    const withoutRetweet = { ...SITE }
    delete withoutRetweet[`${X_WEB_BUNDLE_BASE_URL}assets/Retweet_1.js`]
    const options = { fetchImpl: siteFetch(withoutRetweet) }
    const ids = new XGraphqlOperationIds(options)
    await expect(ids.refresh("CreateTweet")).resolves.toBe(true)
    expect(ids.get("CreateTweet")).toBe("NewCreateTweetId000001")
    expect(ids.get("createTweetNoteTweetMutation")).toBe(
      "NewNoteTweetId00000001"
    )
    // The missing one still fails, and keeps its last known id.
    await expect(ids.refresh("CreateRetweet")).rejects.toThrow(
      /did not define CreateRetweet/
    )
    expect(ids.get("CreateRetweet")).toBe(
      PINNED_X_GRAPHQL_OPERATION_IDS.CreateRetweet
    )
  })

  it("bounds the whole walk in time and every response in size", async () => {
    // A server that never answers: the deadline ends the walk.
    const hanging = vi.fn(
      (_input: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted"))
          )
        })
    )
    await expect(
      resolveXGraphqlOperationIds(["CreateTweet"], {
        fetchImpl: hanging,
        timeoutMs: 20,
      })
    ).rejects.toThrow(/timed out/)

    // An oversized landing page is refused without buffering it.
    await expect(
      resolveXGraphqlOperationIds(["CreateTweet"], {
        fetchImpl: siteFetch({
          [X_WEB_LANDING_URL]: "x".repeat(2048),
        }),
        maxFileBytes: 1024,
      })
    ).rejects.toThrow(/too large/)

    // An oversized chunk is skipped; the walk still finds the others.
    const bigComposer = {
      ...SITE,
      [`${X_WEB_BUNDLE_BASE_URL}assets/Composer_1.js`]:
        SITE[`${X_WEB_BUNDLE_BASE_URL}assets/Composer_1.js`] + " ".repeat(4096),
    }
    await expect(
      resolveXGraphqlOperationIds(["CreateRetweet"], {
        fetchImpl: siteFetch(bigComposer),
        maxFileBytes: 1024,
      })
    ).resolves.toEqual({ CreateRetweet: "NewCreateRetweetId0001" })

    // A total byte budget stops a walk that keeps going.
    await expect(
      resolveXGraphqlOperationIds(["CreateRetweet"], {
        fetchImpl: siteFetch(SITE),
        maxTotalBytes: 100,
      })
    ).rejects.toThrow(/exceeded 100 bytes/)
  })

  it("counts UTF-8 bytes, not UTF-16 units, toward the total budget", async () => {
    // 40 three-byte characters: 40 string units but 120 bytes.
    const wide = {
      ...SITE,
      [`${X_WEB_BUNDLE_BASE_URL}entry-client-logged-out-AbC123.js`]:
        SITE[`${X_WEB_BUNDLE_BASE_URL}entry-client-logged-out-AbC123.js`] +
        "\u20ac".repeat(40),
    }
    const entryUnits =
      wide[`${X_WEB_BUNDLE_BASE_URL}entry-client-logged-out-AbC123.js`]!.length
    await expect(
      resolveXGraphqlOperationIds(["CreateRetweet"], {
        fetchImpl: siteFetch(wide),
        maxTotalBytes: entryUnits + 10,
      })
    ).rejects.toThrow(/exceeded .* bytes/)
  })

  it("stops the walk when x.com refuses a chunk (429/5xx), but skips a missing one", async () => {
    for (const status of [403, 429, 503]) {
      const fetchImpl = vi.fn(async (input: string) => {
        if (input.endsWith("assets/Index_01.js")) {
          return new Response("slow down", { status })
        }
        const body = SITE[input]
        return body === undefined
          ? new Response("missing", { status: 404 })
          : new Response(body, { status: 200 })
      })
      await expect(
        resolveXGraphqlOperationIds(["CreateRetweet"], { fetchImpl })
      ).rejects.toThrow(new RegExp(`walk stopped.*HTTP ${status}`))
      // Landing, entry, then the batch holding Index_01: no further chunks.
      expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4)
    }
  })

  it("reuses a recent resolution instead of re-walking the bundle on repeated 404s", async () => {
    let now = 1_000
    const resolve = vi.fn(async () => ({ ...PINNED_X_GRAPHQL_OPERATION_IDS }))
    const ids = new XGraphqlOperationIds({ resolve, now: () => now })
    await expect(ids.refresh("CreateTweet")).resolves.toBe(false)
    now += X_RESOLUTION_REUSE_MS - 1
    await expect(ids.refresh("CreateTweet")).resolves.toBe(false)
    expect(resolve).toHaveBeenCalledTimes(1)
    now += 2
    await ids.refresh("CreateTweet")
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it("starts from the pinned ids, refreshes single-flight, and reports whether an id changed", async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const resolve = vi.fn(async () => {
      await gate
      return {
        ...PINNED_X_GRAPHQL_OPERATION_IDS,
        CreateTweet: "Rotated0000000000000001",
      }
    })
    const ids = new XGraphqlOperationIds({ resolve })
    expect(ids.url("CreateTweet")).toBe(
      `https://x.com/i/api/graphql/${PINNED_X_GRAPHQL_OPERATION_IDS.CreateTweet}/CreateTweet`
    )
    const a = ids.refresh("CreateTweet")
    const b = ids.refresh("CreateRetweet")
    release()
    await expect(a).resolves.toBe(true)
    await expect(b).resolves.toBe(false)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(ids.get("CreateTweet")).toBe("Rotated0000000000000001")

    const failing = new XGraphqlOperationIds({
      resolve: async () => {
        throw new Error("offline")
      },
    })
    await expect(failing.refresh("CreateTweet")).rejects.toThrow("offline")
    expect(failing.get("CreateTweet")).toBe(
      PINNED_X_GRAPHQL_OPERATION_IDS.CreateTweet
    )
  })

  it("extracts rotated CreateTweet ids with extra providedVariables while url() still targets x.com/i/api/graphql", () => {
    const liveShapeSnippet =
      "params:{id:`NwgCWZ8TWUGzqDDvW7Mutg`,metadata:{},name:`CreateTweet`,operationKind:`mutation`,text:null,providedVariables:{__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider:r,__relay_internal__pv__composerv2enabledrelayprovider:ee}}"
    expect(extractXGraphqlOperationIds(liveShapeSnippet)).toEqual(
      new Map([["CreateTweet", "NwgCWZ8TWUGzqDDvW7Mutg"]])
    )
    const ids = new XGraphqlOperationIds({
      initial: {
        ...PINNED_X_GRAPHQL_OPERATION_IDS,
        CreateTweet: "NwgCWZ8TWUGzqDDvW7Mutg",
      },
    })
    expect(ids.url("CreateTweet")).toBe(
      "https://x.com/i/api/graphql/NwgCWZ8TWUGzqDDvW7Mutg/CreateTweet"
    )
  })
})
