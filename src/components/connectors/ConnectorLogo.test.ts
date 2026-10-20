import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { createSignal } from "solid-js"
import ConnectorLogo, { presentationalSvg } from "./ConnectorLogo"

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

it("uses a recorded OAuth logo and falls back when the image fails", async () => {
  const { container } = render(() =>
    ConnectorLogo({
      mcpClient: true,
      logoKey: "mcp",
      logoUri: "https://example.com/icon.png",
      decorative: true,
    })
  )
  const img = container.querySelector("img")!
  expect(img).not.toBeNull()
  expect(img).toHaveAttribute("referrerpolicy", "no-referrer")
  expect(img).not.toHaveAttribute("crossorigin")
  expect(img).toHaveAttribute("aria-hidden", "true")
  await fireEvent.error(img)
  expect(container.querySelector("img")).toBeNull()
  expect(container.querySelector("svg.text-muted-foreground")).not.toBeNull()
})
it.each([
  "javascript:alert(1)",
  "http://example.com/icon.png",
  "https://user:secret@example.com/icon.png",
])("does not load unsafe logo URI %s", (logoUri) => {
  const { container } = render(() =>
    ConnectorLogo({ mcpClient: true, logoUri })
  )
  expect(container.querySelector("img")).toBeNull()
})

it("does not let an abandoned image error suppress a replacement logo", async () => {
  const [uri, setUri] = createSignal("https://example.com/first.png")
  const { container } = render(() =>
    ConnectorLogo({
      mcpClient: true,
      get logoUri() {
        return uri()
      },
    })
  )
  const first = container.querySelector("img")!
  setUri("https://example.com/second.png")
  const second = container.querySelector("img")!
  expect(second).not.toBe(first)
  await fireEvent.error(first)
  expect(container.querySelector("img")).toBe(second)
  expect(second).toHaveAttribute("src", "https://example.com/second.png")
})

it("retries a revisited logo and ignores errors from its abandoned instance", async () => {
  const [uri, setUri] = createSignal("https://example.com/first.png")
  const { container } = render(() =>
    ConnectorLogo({
      mcpClient: true,
      get logoUri() {
        return uri()
      },
    })
  )
  const first = container.querySelector("img")!
  await fireEvent.error(first)
  expect(container.querySelector("img")).toBeNull()
  setUri("https://example.com/second.png")
  expect(container.querySelector("img")).not.toBeNull()
  setUri("https://example.com/first.png")
  const retry = container.querySelector("img")!
  expect(retry).not.toBeNull()
  expect(retry).not.toBe(first)
  await fireEvent.error(first)
  expect(container.querySelector("img")).toBe(retry)
})
