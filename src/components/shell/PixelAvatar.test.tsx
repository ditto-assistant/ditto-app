import { readFileSync } from "node:fs"
import { render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import PixelAvatar, {
  PIXEL_COLORS,
  PIXEL_PROPS,
  PIXEL_SHAPES,
  pixelLookFor,
  storedPixelLook,
} from "./PixelAvatar"
import { nextOutfit, PIXEL_AUTO_SHAPES } from "./pixelAvatarCustomization"

describe("PixelAvatar", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("always gives Main Ditto tide color, round shape, and no prop", () => {
    const look = pixelLookFor({
      id: "main",
      kind: "main",
      name: "Ditto",
      description: "Code writer music lawyer",
    })
    expect(look).toEqual({ color: "tide", shape: "round", prop: "none" })
  })

  it("honors explicit Pixel avatar customizations on Main Ditto and custom agents", () => {
    expect(
      pixelLookFor({
        id: "main",
        kind: "main",
        name: "Charles",
        pixelLook: { color: "coral", shape: "ears" },
      })
    ).toEqual({ color: "coral", shape: "ears", prop: "none" })

    expect(
      pixelLookFor({
        id: "a1",
        name: "Code",
        paperLook: { body: 1, tint: 4, eyewear: 1 },
        pixelLook: { color: "violet", shape: "drop" },
      })
    ).toMatchObject({ color: "violet", shape: "drop" })

    expect(storedPixelLook({ color: "rose", shape: "bean" })).toEqual({
      color: "rose",
      shape: "bean",
    })
    expect(
      storedPixelLook({ color: "neon", shape: "triangle" })
    ).toBeUndefined()
    expect(storedPixelLook({ body: 2, tint: 1 })).toBeUndefined()
  })

  it("suppresses role props when hideProp is true", () => {
    const { container } = render(() => (
      <PixelAvatar
        id="a2"
        name="Writer"
        size={64}
        pixelLook={{ color: "sky", shape: "squircle" }}
        hideProp
      />
    ))
    const root = container.querySelector(".pixel-avatar")!
    expect(root.getAttribute("data-pixel-color")).toBe("sky")
    expect(root.getAttribute("data-pixel-shape")).toBe("squircle")
    expect(root.querySelector(".pixel-avatar__prop")).toBeNull()
  })

  it("assigns role-matched outfits and colours from agent name/description", () => {
    expect(pixelLookFor({ id: "a1", name: "Code" })).toEqual({
      color: "signal",
      shape: "tall",
      prop: "hoodie",
    })
    expect(pixelLookFor({ id: "a2", name: "Writer" })).toEqual({
      color: "amber",
      shape: "squircle",
      prop: "readers",
    })
    expect(pixelLookFor({ id: "a3", name: "Inbox" })).toEqual({
      color: "violet",
      shape: "wide",
      prop: "headset",
    })
    expect(pixelLookFor({ id: "a4", name: "Legal" })).toEqual({
      color: "silver",
      shape: "round",
      prop: "tie",
    })
    expect(pixelLookFor({ id: "a5", name: "Music" })).toEqual({
      color: "coral",
      shape: "ears",
      prop: "cansmax",
    })
    expect(pixelLookFor({ id: "a6", name: "Study" })).toEqual({
      color: "sky",
      shape: "drop",
      prop: "scholar",
    })
    // Multi-word agents sharing a role keyword keep distinct colours/shapes by id.
    const a54 = pixelLookFor({ id: "archive-54", name: "Archive assistant 54" })
    const a55 = pixelLookFor({ id: "archive-55", name: "Archive assistant 55" })
    expect(a54.prop).toBe("bowtie")
    expect(a55.prop).toBe("bowtie")
    expect(a54.color !== a55.color || a54.shape !== a55.shape).toBe(true)
  })

  it("keeps job costumes for agents with that job", () => {
    // This id used to come up as a chef.
    expect(pixelLookFor({ id: "1773019323460", name: "Life coach" }).prop).toBe(
      "hoodie"
    )
    for (let i = 0; i < 500; i++)
      expect(["toque", "hardhat", "scholar"]).not.toContain(
        pixelLookFor({ id: `a-${i}`, name: "Helper" }).prop
      )
    expect(pixelLookFor({ id: "a1", name: "Meal planner" }).prop).toBe("toque")
  })

  it("wears the clothes that were picked over its role and old look", () => {
    const wear = (outfit: "none" | "beret") =>
      pixelLookFor({
        id: "a1",
        name: "Chef",
        paperLook: { eyewear: 1 },
        pixelLook: { outfit },
      }).prop
    expect(wear("beret")).toBe("beret")
    expect(wear("none")).toBe("none")
    expect(storedPixelLook({ outfit: "beret" })).toEqual({ outfit: "beret" })
    expect(storedPixelLook({ outfit: "cape" })).toBeUndefined()
  })

  it("goes through every outfit before one comes back", () => {
    const tried = [nextOutfit([])]
    while (tried.length < PIXEL_PROPS.length) tried.push(nextOutfit(tried))
    expect(new Set(tried).size).toBe(PIXEL_PROPS.length)
    expect(nextOutfit(tried)).not.toBe(tried.at(-1))
  })

  it("is deterministic for generic ids across the colours, shapes, and props", () => {
    const first = pixelLookFor({ id: "agent-alpha-42", name: "Helper" })
    const second = pixelLookFor({ id: "agent-alpha-42", name: "Helper" })
    expect(first).toEqual(second)
    expect(PIXEL_COLORS).toContain(first.color)
    expect(PIXEL_AUTO_SHAPES).toContain(first.shape)
    expect(PIXEL_PROPS).toContain(first.prop)
  })

  it("keeps the look agents already have when shapes are added", () => {
    expect(PIXEL_AUTO_SHAPES).toEqual([
      "round",
      "squircle",
      "tall",
      "wide",
      "drop",
      "ears",
      "bean",
    ])
    for (let i = 0; i < 200; i++)
      expect(PIXEL_AUTO_SHAPES).toContain(pixelLookFor({ id: `a-${i}` }).shape)
  })

  it("dresses the newer shapes like the first ones", () => {
    const draw = (shape: "round" | "unicorn") => {
      const { container, unmount } = render(() => (
        <PixelAvatar id="x" name="Code" size={96} pixelLook={{ shape }} />
      ))
      const parts = container.querySelectorAll("[data-sway] > *").length
      unmount()
      return parts
    }
    expect(draw("unicorn")).toBe(draw("round"))
  })

  it("draws picked shapes with their ears and horns when flat", () => {
    for (const shape of PIXEL_SHAPES) {
      const { container, unmount } = render(() => (
        <PixelAvatar id="x" kind="main" size={40} pixelLook={{ shape }} />
      ))
      const { outer, extras } = COMPANION_HEAD_SHAPES[shape]
      const paths = [...container.querySelectorAll("path")].map((path) =>
        path.getAttribute("d")
      )
      if (extras) expect(paths).toEqual(expect.arrayContaining([extras, outer]))
      unmount()
    }
  })

  it("respects stored legacy PaperLook tint and body indices", () => {
    const look = pixelLookFor({
      id: "agent-stored",
      name: "Custom",
      paperLook: { body: 1, tint: 4, eyewear: 1 },
    })
    expect(look.shape).toBe("squircle")
    expect(look.color).toBe("silver")
    expect(look.prop).toBe("readers")
  })

  it("pauses animations when off screen and switches to thinking face while working", () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )

    const { container } = render(() => (
      <PixelAvatar id="main" kind="main" size={40} working />
    ))
    const root = container.querySelector(".pixel-avatar")!
    expect(root.classList.contains("pixel-avatar--working")).toBe(true)
    expect(root.getAttribute("data-pixel-face")).toBe("thinking")
    expect(root.getAttribute("data-motion")).toBe("running")
    expect(root.querySelector("svg g[data-sway]")).not.toBeNull()

    report([{ isIntersecting: false }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("paused")

    report([{ isIntersecting: true }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("running")
  })

  it("reflects live emote mood overrides", () => {
    const { container } = render(() => (
      <PixelAvatar id="main" kind="main" size={40} mood="celebrate" />
    ))
    expect(
      container.querySelector(".pixel-avatar")?.getAttribute("data-pixel-face")
    ).toBe("joy")
  })

  it("uses minimal compact rendering at sidebar sizes and detailed props at larger sizes", () => {
    const { container: small } = render(() => (
      <PixelAvatar id="a2" name="Writer" size={36} />
    ))
    const smallRoot = small.querySelector(".pixel-avatar")!
    expect(smallRoot.getAttribute("data-pixel-tier")).toBe("compact")
    expect(smallRoot.querySelector(".pixel-avatar__prop")).toBeNull()
    expect(smallRoot.querySelector(".pixel-avatar__bits")).toBeNull()

    const { container: large } = render(() => (
      <PixelAvatar id="a2" name="Writer" size={64} />
    ))
    const largeRoot = large.querySelector(".pixel-avatar")!
    expect(largeRoot.getAttribute("data-pixel-tier")).toBe("detailed")
    expect(largeRoot.querySelector(".pixel-avatar__prop")).not.toBeNull()
    for (const avatar of [smallRoot, largeRoot]) {
      expect(avatar.querySelector(".pixel-avatar__face")).not.toBeNull()
      expect(
        avatar.querySelector(
          "pattern, stop, .pixel-avatar__bits, .pixel-avatar__halo"
        )
      ).toBeNull()
      expect(avatar.getAttribute("style")).toContain("--px-blink-delay")
    }
  })

  it("bobs in a few small moves, not one per screen refresh", () => {
    // Each move of an SVG part lays the page out again. A smooth curve here
    // costs a streaming reply about 8 MB a second.
    const css = readFileSync("src/components/shell/PixelAvatar.css", "utf8")
    const rule = css.match(
      /\.pixel-avatar--working \[data-sway\] \{([^}]*)\}/
    )![1]
    const moves = rule
      .match(/animation-timing-function:\s*linear\(([^)]*)\)/)![1]
      .split(",")
      .map((move) => move.trim().split(/\s+/).map(parseFloat))
    expect(moves.length).toBeLessThanOrEqual(12)
    // Every move holds still from its start until the next one begins.
    let at = 0
    for (const [, from, to] of moves) {
      expect(from).toBe(at)
      expect(to).toBeGreaterThan(from)
      at = to
    }
    expect(at).toBe(100)
  })
})
