import { describe, expect, it } from "vitest"
import {
  boundsAt,
  boundsBetween,
  defaultAnchor,
  fitHeight,
  fitWidth,
  GROW_MS,
  LAUNCHER_SIZE,
  parseSize,
} from "./size"

const area = { x: 0, y: 25, width: 1512, height: 900 }
const chrome = 65
const lines = (count: number) => 36 + (count - 1) * 26
const fit = (text: number, extras = 0, atLeast = 0) =>
  fitHeight({ text, extras, chrome }, atLeast, area)

describe("launcher size", () => {
  it("grows by what is written, and keeps the list as it was", () => {
    const empty = fit(lines(1))
    expect(empty.height).toBe(LAUNCHER_SIZE.height)
    const long = fit(lines(10), 54)
    expect(long.height).toBe(LAUNCHER_SIZE.height + 9 * 26 + 54)
    expect(long.list).toBe(empty.list)
    expect(long.text).toBe(lines(10))
  })

  it("gives a full screen to the prompt, but never the whole list", () => {
    const { height, text, list } = fit(lines(20))
    expect(height).toBe(area.height - 32)
    expect(text).toBe(lines(20))
    expect(list).toBeLessThan(fit(lines(1)).list)
    const endless = fit(lines(400))
    expect(endless.text).toBeLessThan(lines(400))
    expect(endless.list).toBe(176)
  })

  it("keeps its size while a chat is picked for a long prompt", () => {
    const picking = fit(lines(1), 30, 700)
    expect(picking.height).toBe(700)
    expect(picking.text + picking.list + 30 + chrome).toBe(700)
  })

  it("widens for a long prompt without flickering at the edge", () => {
    expect(fitWidth(lines(6), false, area)).toBe(720)
    expect(fitWidth(lines(7), false, area)).toBe(960)
    expect(fitWidth(lines(5), true, area)).toBe(960)
    expect(fitWidth(lines(4), true, area)).toBe(720)
    expect(fitWidth(lines(7), false, { width: 800, height: 600 })).toBe(768)
  })

  it("grows down from where it is, and up only where the screen ends", () => {
    const anchor = defaultAnchor(area)
    const small = boundsAt(anchor, LAUNCHER_SIZE, area)
    const wide = boundsAt(anchor, { width: 960, height: 600 }, area)
    expect(wide.y).toBe(small.y)
    expect(wide.x).toBe(small.x - 120)
    const tall = boundsAt(anchor, { width: 960, height: 868 }, area)
    expect(tall.y).toBe(area.y + 16)
  })

  it("stays on the screen by an edge, and where the person left it", () => {
    const corner = { x: area.width - 360, y: 500 }
    const wide = boundsAt(corner, { width: 960, height: 600 }, area)
    expect(wide.x + wide.width).toBe(area.width)
    expect(wide.y + wide.height).toBe(500 + LAUNCHER_SIZE.height)
    const off = { x: 100, y: 100 }
    expect(boundsAt(off, LAUNCHER_SIZE, area).x).toBe(-260)
  })

  it("ends exactly where it was going", () => {
    const from = { x: 0, y: 0, width: 720, height: 460 }
    const to = { x: -120, y: 7, width: 960, height: 811 }
    expect(boundsBetween(from, to, 0)).toEqual(from)
    expect(boundsBetween(from, to, GROW_MS)).toEqual(to)
  })

  it("takes only a real size from the panel", () => {
    expect(parseSize(960, 700.4)).toEqual({ width: 960, height: 700 })
    expect(parseSize(1, 1)).toEqual(LAUNCHER_SIZE)
    expect(parseSize("960", 700)).toBeNull()
    expect(parseSize(Number.NaN, 700)).toBeNull()
  })
})
