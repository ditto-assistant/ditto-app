import { describe, expect, it } from "vitest"
import { parseRenderRoute, renderRoute } from "../../sim-runtime/src/render"
import { type BrandAssetRegistry, BrandAssetsUnavailableError } from "./brand"
import type { Theme } from "./html"
import { RenderParamError } from "./params"
import {
  handleRender,
  render,
  RENDER_KINDS,
  renderFromQuery,
  renderHTML,
  type RenderKind,
} from "./render"

const KINDS = Object.keys(RENDER_KINDS) as RenderKind[]
const THEMES: Theme[] = ["light", "dark", "auto"]

/** A reviewed-asset registry for tests only: a 1x1 SVG, not a real mark. */
const TEST_ASSETS: BrandAssetRegistry = {
  stripe: { name: "Test Pay", logo: "data:image/svg+xml;base64,PHN2Zy8+" },
  slack: { name: "Test Chat", logo: "data:image/svg+xml;base64,PHN2Zy8+" },
  github: { name: "Test Review", logo: "data:image/svg+xml;base64,PHN2Zy8+" },
  gmail: { name: "Test Mail", logo: "data:image/svg+xml;base64,PHN2Zy8+" },
}

/** Every variant worth checking for network access and determinism. */
function variants(): { name: string; html: string }[] {
  const out: { name: string; html: string }[] = []
  for (const kind of KINDS) {
    for (const theme of THEMES) {
      out.push({
        name: `${kind}/${theme}`,
        html: renderHTML(kind, {}, { theme }),
      })
    }
    out.push({
      name: `${kind}/official`,
      html: renderHTML(
        kind,
        {},
        { brandAssets: "official", assets: TEST_ASSETS }
      ),
    })
  }
  for (const state of ["processing", "success"]) {
    out.push({
      name: `stripe-checkout/${state}`,
      html: renderHTML("stripe-checkout", { state }),
    })
  }
  out.push({
    name: "stripe-checkout/wired",
    html: renderHTML("stripe-checkout", {
      payAction: "/__ditto_sim/checkout/inv_1/complete",
      cancelHref: "/invoices/inv_1?checkout=cancelled",
    }),
  })
  out.push({
    name: "github-pr/merged",
    html: renderHTML("github-pr", { state: "merged" }),
  })
  return out
}

describe("snapshots", () => {
  for (const kind of KINDS) {
    it(`${kind} renders its fictional defaults`, () => {
      expect(renderHTML(kind, {}, { theme: "light" })).toMatchSnapshot()
    })
  }
  it("stripe-checkout success state", () => {
    expect(
      renderHTML("stripe-checkout", { state: "success" }, { theme: "dark" })
    ).toMatchSnapshot()
  })
})

describe("network-free output", () => {
  for (const { name, html } of variants()) {
    it(`${name} references nothing outside the page`, () => {
      // No absolute or protocol-relative URL anywhere in the document.
      expect(html).not.toMatch(/\b(?:https?|wss?|ftp):\/\//i)
      expect(html).not.toMatch(
        /(?:src|href|action|srcset|poster)\s*=\s*["']?\s*\/\//i
      )
      // No script, external stylesheet, font, frame or CSS import.
      expect(html).not.toMatch(
        /<(?:script|link|iframe|object|embed|video|audio|source)\b/i
      )
      expect(html).not.toMatch(/@import|@font-face/i)
      // url(...) and src= only ever point at inline data.
      for (const m of html.matchAll(/url\(\s*["']?([^"')]+)/gi)) {
        expect(m[1]).toMatch(/^data:/)
      }
      for (const m of html.matchAll(/\ssrc\s*=\s*"([^"]*)"/gi)) {
        expect(m[1]).toMatch(/^data:image\//)
      }
      // The CSP that blocks anything else is present.
      expect(html).toContain(`content="default-src 'none';`)
    })
  }
})

describe("determinism", () => {
  it("renders every variant to the same bytes twice", () => {
    const a = variants()
    const b = variants()
    expect(b.map((v) => v.html)).toEqual(a.map((v) => v.html))
  })

  it("renders from a query the same as from params", () => {
    const params = { amount: "$90.00", merchant: "Fernhill Bakery" }
    const route = parseRenderRoute(
      renderRoute("stripe-checkout", { ...params, theme: "dark" })
    )!
    expect(renderFromQuery(route.kind, route.query).html).toBe(
      renderHTML("stripe-checkout", params, { theme: "dark" })
    )
  })
})

describe("illustration label", () => {
  it("is on by default and off only when disabled", () => {
    for (const kind of KINDS) {
      expect(renderHTML(kind)).toContain(">Illustration</div>")
      expect(renderHTML(kind, {}, { illustrationLabel: false })).not.toContain(
        'ditto-illustration"'
      )
    }
    const q = new URLSearchParams("illustrationLabel=0")
    expect(handleRender("gmail-inbox", q)).not.toContain(">Illustration</div>")
  })
})

describe("brand rules", () => {
  it("defaults to neutral styling with no third-party names", () => {
    for (const kind of KINDS) {
      const r = render(kind)
      expect(r.brand).toEqual({
        service: RENDER_KINDS[kind].service,
        assets: "none",
        reviewRequired: false,
      })
      expect(r.html).toContain(`data-brand-assets="none"`)
      // The service id is in data attributes (lowercase); no name on the page.
      expect(r.html).not.toMatch(/\b(Stripe|Slack|GitHub|Gmail|Google)\b/)
      expect(r.html).not.toContain("<img")
    }
  })

  it("refuses official assets until a reviewed asset exists", () => {
    for (const kind of KINDS) {
      expect(() => render(kind, {}, { brandAssets: "official" })).toThrow(
        BrandAssetsUnavailableError
      )
    }
  })

  it("uses reviewed assets and flags the render for review", () => {
    const r = render(
      "slack-message",
      {},
      { brandAssets: "official", assets: TEST_ASSETS }
    )
    expect(r.brand.reviewRequired).toBe(true)
    expect(r.html).toContain(`data-brand-review="required"`)
    expect(r.html).toContain(
      `<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Test Chat">`
    )
  })

  it("refuses a registered asset that is not inline data", () => {
    const bad: BrandAssetRegistry = { gmail: { name: "X", logo: "/logo.svg" } }
    expect(() =>
      render("gmail-inbox", {}, { brandAssets: "official", assets: bad })
    ).toThrow(/data:image URI/)
  })
})

describe("parameters", () => {
  it("rejects unknown keys and bad values", () => {
    expect(() =>
      handleRender("stripe-checkout", new URLSearchParams("amout=1"))
    ).toThrow(RenderParamError)
    expect(() =>
      handleRender("github-pr", new URLSearchParams("number=abc"))
    ).toThrow(/number/)
    expect(() =>
      handleRender("github-pr", new URLSearchParams("labels={}"))
    ).toThrow(/array/)
    expect(() =>
      handleRender("gmail-inbox", new URLSearchParams("brandAssets=real"))
    ).toThrow()
    expect(handleRender("not-a-kind", new URLSearchParams())).toBeUndefined()
  })

  it("keeps links and form targets on the simulator's origin", () => {
    for (const href of [
      "https://pay.example/x",
      "//evil.example/x",
      "javascript:alert(1)",
    ]) {
      expect(() => renderHTML("stripe-checkout", { payAction: href })).toThrow(
        /same-origin/
      )
      expect(() => renderHTML("stripe-checkout", { cancelHref: href })).toThrow(
        /same-origin/
      )
    }
  })

  it("escapes every parameter", () => {
    const html = renderHTML("slack-message", {
      channel: '<img src=x onerror="1">',
      messages: [{ author: "<b>x</b>", time: "now", text: "*hi* <script>" }],
    })
    expect(html).not.toContain("<img src=x")
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
    expect(html).toContain("<strong>hi</strong>")
  })

  it("moves checkout to success with a script-free GET form", () => {
    const html = renderHTML(
      "stripe-checkout",
      { amount: "$5.00" },
      { theme: "dark" }
    )
    expect(html).toContain(`<form method="get" action="">`)
    expect(html).toContain(`name="amount" value="$5.00"`)
    expect(html).toContain(`name="state" value="success"`)
    expect(html).toContain(`name="theme" value="dark"`)
    const wired = renderHTML("stripe-checkout", {
      payAction: "/__ditto_sim/pay",
    })
    expect(wired).toContain(`<form method="post" action="/__ditto_sim/pay">`)
  })
})
