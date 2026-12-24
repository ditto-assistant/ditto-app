/**
 * Lifts real UI out of a running app for a launch film: one element becomes a
 * transparent 3x PNG plus the boxes of its named parts, which film.js uses to
 * fill the card in and to land the cursor on the real button.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Locator } from "playwright"

export const LIFT_SCALE = 3

type Box = { x: number; y: number; w: number; h: number }

export interface LiftOptions {
  /** Named boxes inside the element: rows to fill in, buttons to click. */
  parts?: Record<string, Locator>
  /** CSS px to add above the element, for a control drawn in two pieces. */
  growTop?: number
  /** Keep only this many CSS px from the left, for a row that is mostly empty. */
  cropWidth?: number
  /** Corner radius, when the element's own style does not carry it. */
  radius?: number
}

async function describe(
  el: Locator,
  { parts = {}, growTop = 0, cropWidth, radius }: LiftOptions
) {
  const raw = await el.boundingBox()
  if (!raw) throw new Error("lift: the element is not visible")
  const box = {
    x: raw.x,
    y: raw.y - growTop,
    width: Math.min(raw.width, cropWidth ?? raw.width),
    height: raw.height + growTop,
  }
  const out: Record<string, Box> = {}
  for (const [name, part] of Object.entries(parts)) {
    const b = await part.boundingBox()
    if (!b) throw new Error(`lift: part "${name}" is not visible`)
    out[name] = { x: b.x - box.x, y: b.y - box.y, w: b.width, h: b.height }
  }
  const style = await el.evaluate((node) => {
    let bg = "transparent"
    for (let n: Element | null = node; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor
      // Skip translucent layers: the card behind the picture must be solid.
      if (c !== "transparent" && !c.startsWith("rgba(") && !c.includes("/")) {
        bg = c
        break
      }
    }
    return { bg, radius: parseFloat(getComputedStyle(node).borderRadius) || 0 }
  })
  return {
    box,
    info: {
      w: box.width,
      h: box.height,
      bg: style.bg,
      radius: radius ?? style.radius,
      parts: out,
    },
  }
}

const folder = (work: string) => {
  const dir = resolve(work, "lifts")
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Saves `<work>/lifts/<name>.png` and `.json`. */
export async function lift(
  work: string,
  name: string,
  el: Locator,
  options: LiftOptions = {}
) {
  const dir = folder(work)
  await el.scrollIntoViewIfNeeded()
  const { box, info } = await describe(el, options)
  const path = resolve(dir, `${name}.png`)
  if (options.growTop || options.cropWidth)
    await el.page().screenshot({ path, animations: "disabled", clip: box })
  else await el.screenshot({ path, animations: "disabled" })
  writeFileSync(resolve(dir, `${name}.json`), JSON.stringify(info, null, 1))
}

/** Types into the focused field, saving `el` after every character. */
export async function liftTyping(
  work: string,
  name: string,
  el: Locator,
  text: string,
  options: LiftOptions = {}
) {
  const dir = folder(work)
  const page = el.page()
  const chars = [...text]
  let { box, info } = await describe(el, { ...options, parts: {} })
  const { width, height } = box
  for (let i = 0; i <= chars.length; i++) {
    if (i) await page.keyboard.type(chars[i - 1]!)
    await page.waitForTimeout(i ? 20 : 200)
    await page.screenshot({
      path: resolve(dir, `${name}.${i}.png`),
      animations: "disabled",
      caret: "initial",
      clip: box,
    })
  }
  ;({ box, info } = await describe(el, options))
  if (Math.abs(box.width - width) > 1 || Math.abs(box.height - height) > 1)
    throw new Error(
      `lift: "${name}" changed size while typing; use a shorter line or set cropWidth`
    )
  writeFileSync(
    resolve(dir, `${name}.json`),
    JSON.stringify({ ...info, states: chars.length + 1 }, null, 1)
  )
}
