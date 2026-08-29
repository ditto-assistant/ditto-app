/// <reference lib="dom" />
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import DittoAvatar from "@/components/brand/DittoAvatar"
import DittoGlyph from "@/components/brand/DittoGlyph"
import DittoLoader from "@/components/brand/DittoLoader"
import DittoLogo from "@/components/brand/DittoLogo"
import DittoStepDots from "@/components/brand/DittoStepDots"
import DittoThinking from "@/components/brand/DittoThinking"
import { IconPlus } from "@/components/brand/icons"

const brandStyles = readFileSync(
  resolve("src/components/brand/brand.css"),
  "utf8"
)
const wordmarkAsset = readFileSync(
  resolve("public/assets/v2-onboarding/ditto-wordmark.svg"),
  "utf8"
)
const paperDittoAsset = readFileSync(
  resolve("public/assets/v2-onboarding/ditto-glyph-static.svg"),
  "utf8"
)

afterEach(() => cleanup())

describe("DittoGlyph", () => {
  it("renders an accessible image named Ditto by default", () => {
    render(() => <DittoGlyph />)
    expect(screen.getByRole("img", { name: "Ditto" })).toBeTruthy()
  })

  it("is hidden from the tree when decorative", () => {
    const { container } = render(() => <DittoGlyph label="" />)
    const svg = container.querySelector("svg")
    expect(svg?.getAttribute("aria-hidden")).toBe("true")
    expect(svg?.getAttribute("role")).toBeNull()
  })

  it("applies motion classes", () => {
    const { container } = render(() => <DittoGlyph thinking typeIn wink />)
    const svg = container.querySelector("svg")
    expect(svg?.classList.contains("ditto-glyph-thinking")).toBe(true)
    expect(svg?.classList.contains("ditto-glyph-type-in")).toBe(true)
    expect(svg?.classList.contains("ditto-wink")).toBe(true)
  })

  it("renders the canonical Paper Ditto asset", () => {
    const { container } = render(() => <DittoGlyph />)
    const svg = container.querySelector("svg")
    const image = svg?.querySelector("image")

    expect(svg).toHaveAttribute("viewBox", "0 0 96 96")
    expect(svg).toHaveAttribute("data-ditto-mark", "paperditto")
    expect(svg).toHaveClass("ditto-paper-mark")
    // The static (frozen) variant: SVG <image> rasterizes at t=0, where the
    // animated source's entrance animation still hides every element.
    expect(image).toHaveAttribute(
      "href",
      "/assets/v2-onboarding/ditto-glyph-static.svg"
    )
    expect(image).toHaveAttribute("aria-hidden", "true")
    expect(paperDittoAsset).toContain('class="paperditto"')
    expect(paperDittoAsset).toContain('viewBox="0 0 96 96"')
    expect(paperDittoAsset).toContain('class="pd-eye"')
    expect(paperDittoAsset).toContain('class="pd-smile pd-ink"')
  })

  it("neutralizes the warm Paper Ditto fill in dark mode", () => {
    expect(brandStyles).toMatch(
      /html\.dark \.ditto-paper-mark > image\s*\{\s*filter: saturate\(0\);\s*\}/
    )
    expect(brandStyles).not.toMatch(
      /html:not\(\.dark\) \.ditto-paper-mark > image[\s\S]*?filter:/
    )
  })

  it("closes every visible eyelid top-to-bottom in screen space", () => {
    expect(brandStyles).not.toContain("ditto-wink-blink-x")
    expect(brandStyles).not.toMatch(
      /@keyframes\s+(?:ditto-[\w-]*wink|dl-wink)[\s\S]*?scaleX\(0\.12\)/
    )
    expect(brandStyles).toMatch(
      /\.ditto-wink \.ditto-dot[\s\S]*?animation: ditto-wink-blink/
    )
    expect(brandStyles).toMatch(
      /@keyframes ditto-wink-blink[\s\S]*?transform: scaleY\(0\.12\)/
    )
    expect(brandStyles).toMatch(
      /@keyframes dl-wink[\s\S]*?transform: scaleY\(0\.12\)/
    )
    expect(wordmarkAsset).toContain(
      "@keyframes wink{45%{transform:scaleY(.12)}}"
    )
  })

  it("marks face-mode uses without rotating Paper Ditto", () => {
    const { container } = render(() => <DittoGlyph face />)
    expect(
      container.querySelector("svg")?.classList.contains("ditto-smiley")
    ).toBe(true)
    expect(brandStyles).toMatch(/\.ditto-smiley\s*\{\s*transform: none;/)
  })

  it("respects the size prop", () => {
    const { container } = render(() => <DittoGlyph size={64} />)
    const svg = container.querySelector("svg")
    expect(svg?.getAttribute("width")).toBe("64")
    expect(svg?.getAttribute("height")).toBe("64")
  })
})

describe("DittoLogo", () => {
  it("renders the wordmark as an accessible image named Ditto", () => {
    const { container } = render(() => <DittoLogo />)
    expect(screen.getByRole("img", { name: "Ditto" })).toBeTruthy()
    // Every letterform part is present: 2 colon dots, then bowl, i-stem,
    // two t-stems, two crossbars, and the o — 7 stroke parts.
    expect(container.querySelectorAll(".ditto-dot").length).toBe(2)
    expect(container.querySelectorAll(".ditto-stroke-part").length).toBe(7)
  })

  it("applies the optional wink class", () => {
    const { container } = render(() => <DittoLogo wink />)
    const svg = container.querySelector("svg")
    expect(svg?.classList.contains("ditto-wink")).toBe(true)
  })

  it("slightly overlaps each T foot with its stem", () => {
    const { container } = render(() => <DittoLogo />)
    const overlap = (stemSelector: string, footSelector: string) => {
      const stem = container.querySelector(stemSelector)
      const foot = container.querySelector(footSelector)
      const stemX = Number.parseFloat(
        stem?.getAttribute("d")?.match(/M\s*([\d.]+)/)?.[1] ?? "NaN"
      )
      const strokeWidth = Number.parseFloat(
        stem?.getAttribute("stroke-width") ?? "NaN"
      )
      const footX = Number.parseFloat(foot?.getAttribute("x") ?? "NaN")
      return stemX + strokeWidth / 2 - footX
    }

    expect(overlap(".ditto-t1-stem", ".ditto-t1-foot")).toBeGreaterThanOrEqual(
      0.25
    )
    expect(overlap(".ditto-t2-stem", ".ditto-t2-foot")).toBeGreaterThanOrEqual(
      0.25
    )
  })
})

describe("DittoLoader", () => {
  it("announces loading and flips to done", () => {
    const { container } = render(() => <DittoLoader done />)
    expect(screen.getByRole("status", { name: "Loaded" })).toBeTruthy()
    expect(
      container
        .querySelector(".ditto-spinner")
        ?.classList.contains("ditto-spinner-done")
    ).toBe(true)
  })

  it("renders orbit, corners, and eyes", () => {
    const { container } = render(() => <DittoLoader />)
    expect(container.querySelector(".dl-orbit")).toBeTruthy()
    expect(container.querySelectorAll(".dl-bar").length).toBe(2)
    expect(container.querySelectorAll(".dl-eye").length).toBe(2)
  })
})

describe("brand icons + micro-components", () => {
  it("icons are decorative by default and named when labeled", () => {
    const { container } = render(() => <IconPlus label="Add" />)
    expect(screen.getByRole("img", { name: "Add" })).toBeTruthy()
    const { container: c2 } = render(() => <IconPlus />)
    expect(c2.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
    expect(container.querySelector("svg.ditto-icon")).toBeTruthy()
  })

  it("step dots announce progress and mark states", () => {
    const { container } = render(() => <DittoStepDots count={4} active={1} />)
    expect(screen.getByRole("img", { name: "Step 2 of 4" })).toBeTruthy()
    const dots = container.querySelectorAll(".ditto-step-dot")
    expect(dots.length).toBe(4)
    expect(dots[0].getAttribute("data-state")).toBe("done")
    expect(dots[1].getAttribute("data-state")).toBe("active")
    expect(dots[3].getAttribute("data-state")).toBe("todo")
  })

  it("avatar derives initials from the first two words", () => {
    render(() => <DittoAvatar name="Alan Gothard" />)
    const avatar = screen.getByRole("img", { name: "Alan Gothard" })
    expect(avatar.textContent).toBe("AG")
  })
})

describe("DittoThinking", () => {
  it("announces status with a default label", () => {
    render(() => <DittoThinking />)
    expect(
      screen.getByRole("status", { name: "Ditto is thinking" })
    ).toBeTruthy()
  })

  it("shows a visible caption when provided", () => {
    render(() => <DittoThinking label="Remembering…" />)
    expect(screen.getByText("Remembering…")).toBeTruthy()
  })

  it("renders the loader's sweep mark, never landed", () => {
    const { container } = render(() => <DittoThinking />)
    const svg = container.querySelector("svg")
    expect(svg?.classList.contains("ditto-spinner")).toBe(true)
    expect(svg?.classList.contains("ditto-spinner-done")).toBe(false)
    expect(container.querySelector(".dl-orbit")).toBeTruthy()
  })
})
