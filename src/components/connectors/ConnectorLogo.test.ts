import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import ConnectorLogo, { presentationalSvg, swayableSvg } from "./ConnectorLogo"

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

describe("swayableSvg", () => {
  it("wraps the whole drawing in one sway group inside the root", () => {
    expect(
      swayableSvg('<svg viewBox="0 0 24 24"><defs/><path d="M0 0"/></svg>')
    ).toBe(
      '<svg viewBox="0 0 24 24"><g data-sway=""><defs/><path d="M0 0"/></g></svg>'
    )
    expect(swayableSvg("<svg><path/></svg>")).toBe(
      '<svg><g data-sway=""><path/></g></svg>'
    )
  })

  it("leaves a self-closing root or non-SVG markup alone", () => {
    expect(swayableSvg('<svg aria-hidden="true"/>')).toBe(
      '<svg aria-hidden="true"/>'
    )
    expect(swayableSvg("<span>x</span>")).toBe("<span>x</span>")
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
  "chatgpt",
  "claude",
  "claude-code",
  "cursor",
  "openai",
  "gemini",
  "opencode",
  "antigravity",
  "ditto",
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

it("uses the ChatGPT/OpenAI icon for codex and Claude's brand color for claude", () => {
  const codex = render(() =>
    ConnectorLogo({ logoKey: "codex", mcpClient: true, decorative: true })
  )
  expect(codex.container.querySelector("svg title")?.textContent).toBe("OpenAI")

  const claude = render(() =>
    ConnectorLogo({ logoKey: "claude", mcpClient: true, decorative: true })
  )
  expect(claude.container.querySelector("svg path")?.getAttribute("fill")).toBe(
    "#D97757"
  )
})

it("draws the Ditto CLI mark in currentColor so it reads on both themes", () => {
  const { container } = render(() =>
    ConnectorLogo({ logoKey: "ditto", mcpClient: true, decorative: true })
  )
  const svg = container.querySelector("span[aria-hidden='true'] svg")
  expect(svg?.getAttribute("fill")).toBe("currentColor")
  // No mask or id: several copies on one page cannot collide.
  expect(container.querySelector("[id]")).toBeNull()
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

it.each([
  [{ logoKey: "highlevel", provider: "mcp-highlevel" }],
  [{ provider: "mcp-highlevel" }],
])("shows HighLevel's official mark for %o", (props) => {
  const { container } = render(() => ConnectorLogo(props))
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    "/assets/integrations/highlevel-mark.svg"
  )
  expect(container.querySelector("svg.text-muted-foreground")).toBeNull()
})

it("draws a branded connector's API-served logo over any bundled mark", () => {
  const url = "https://api.example/api/v5/branded-connectors/acme/logo?v=1"
  const { container } = render(() =>
    ConnectorLogo({ logoKey: "slack", logoUrl: url })
  )
  expect(container.querySelector("img")?.getAttribute("src")).toBe(url)
  expect(container.querySelector("svg.text-muted-foreground")).toBeNull()
})

it("falls back from an API-served logo that fails to load", () => {
  const { container } = render(() =>
    ConnectorLogo({
      logoKey: "unbranded",
      logoUrl: "https://api.example/broken.svg",
    })
  )
  const img = container.querySelector("img")
  expect(img).not.toBeNull()
  img?.dispatchEvent(new Event("error"))
  flush()
  expect(container.querySelector("img")).toBeNull()
  expect(container.querySelector("svg.text-muted-foreground")).not.toBeNull()
})
