import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import gmailSvg from "./brand-icons/gmail.svg?raw"
import googleCalendarSvg from "./brand-icons/googlecalendar.svg?raw"
import ConnectorLogo, {
  hasConnectorLogo,
  presentationalSvg,
} from "./ConnectorLogo"

describe("presentationalSvg", () => {
  it("drops the vendored role=img so the glyph is not a second unnamed image", () => {
    const out = presentationalSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img"><path d="M0 0"/></svg>'
    )
    expect(out).not.toContain('role="img"')
    expect(out).toContain('aria-hidden="true"')
    expect(out).toContain('<path d="M0 0"/>')
  })

  it("hides a glyph that never carried a role", () => {
    const out = presentationalSvg(
      '<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>'
    )
    expect(out).toContain('aria-hidden="true"')
  })

  it("handles a self-closing root", () => {
    expect(presentationalSvg('<svg role="img"/>')).toBe(
      '<svg aria-hidden="true"/>'
    )
  })

  it("leaves an existing aria-hidden alone", () => {
    const out = presentationalSvg(
      '<svg aria-hidden="true" role="img"><path/></svg>'
    )
    expect(out.match(/aria-hidden/g)).toHaveLength(1)
    expect(out).not.toContain("role=")
  })

  it("only rewrites the root element", () => {
    const out = presentationalSvg(
      '<svg role="img"><g role="presentation"><path/></g></svg>'
    )
    expect(out).toContain('<g role="presentation">')
  })
})

afterEach(cleanup)
it.each(["constructor", "__proto__", "toString"])(
  "uses a neutral glyph for unsupported brand %s",
  (provider) => {
    const { container } = render(() => ConnectorLogo({ provider }))
    expect(container.querySelector("svg.text-muted-foreground")).not.toBeNull()
  }
)

it.each([
  "grok",
  "codex",
  "claude",
  "cursor",
  "openai",
  "gemini",
  "opencode",
  "antigravity",
])("keeps %s client marks opt-in", (logoKey) => {
  const legacy = render(() => ConnectorLogo({ logoKey }))
  expect(
    legacy.container.querySelector("svg.text-muted-foreground")
  ).not.toBeNull()
  const enabled = render(() =>
    ConnectorLogo({ logoKey, mcpClient: true, decorative: true })
  )
  expect(
    enabled.container.querySelector("svg.text-muted-foreground")
  ).toBeNull()
  expect(
    enabled.container.querySelector("span[aria-hidden='true'] svg")
  ).not.toBeNull()
  expect(enabled.container.querySelector('[role="img"]')).toBeNull()
})

it.each(["", " ", "unknown-brand"])(
  "uses the provider image when logoKey is %s",
  (logoKey) => {
    const { container } = render(() =>
      ConnectorLogo({ logoKey, provider: "groupme" })
    )
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/assets/integrations/groupme.png"
    )
  }
)

describe("hasConnectorLogo", () => {
  it("covers every Composio toolkit the first-run tiles offer", () => {
    for (const slug of ["gmail", "googlecalendar", "slack", "whatsapp"])
      expect(hasConnectorLogo(slug), slug).toBe(true)
    expect(hasConnectorLogo("GMAIL")).toBe(true)
    expect(hasConnectorLogo("notion")).toBe(false)
    expect(hasConnectorLogo(undefined)).toBe(false)
  })
})

describe("bundled Google logos", () => {
  // Inline SVG ids are document-global: an unprefixed "a" in two logos would
  // paint one with the other's gradient.
  it.each([
    ["gmail", gmailSvg],
    ["googlecalendar", googleCalendarSvg],
  ])("%s keeps every id and reference under its own prefix", (slug, svg) => {
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
    const refs = [...svg.matchAll(/(?:url\(#|href="#)([^)"]+)/g)].map(
      (m) => m[1]
    )
    expect(ids.length).toBeGreaterThan(0)
    for (const id of [...ids, ...refs]) expect(id).toMatch(`${slug}-`)
  })
})
