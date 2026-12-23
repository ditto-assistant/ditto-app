/** record-lib's `renderOf`: which third-party render a page URL shows. */
import { describe, expect, test } from "vitest"
import { RENDER_ROUTE_PREFIX, renderOf } from "./record-lib"

describe("renderOf", () => {
  test("reads the kind and brand assets from a render URL", () => {
    expect(RENDER_ROUTE_PREFIX).toBe("/__ditto_sim/render/")
    expect(
      renderOf(
        "http://127.0.0.1:3011/__ditto_sim/render/stripe-checkout?amount=%245"
      )
    ).toEqual({
      kind: "stripe-checkout",
      brandAssets: "none",
    })
    expect(
      renderOf(
        "http://127.0.0.1:3011/__ditto_sim/render/slack-message?brandAssets=official"
      )
    ).toEqual({
      kind: "slack-message",
      brandAssets: "official",
    })
  })

  test("is null for app pages and junk", () => {
    expect(renderOf("http://127.0.0.1:3011/invoices/1")).toBeNull()
    expect(renderOf("http://127.0.0.1:3011/__ditto_sim/render/")).toBeNull()
    expect(renderOf("not a url")).toBeNull()
  })
})
