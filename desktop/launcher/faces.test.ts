import { describe, expect, it } from "vitest"
import { readChats } from "./chatList"
import { GROK_WINDOW, grokElements } from "./chatList.fixtures"
import { type Bitmap, colorDisc, cutOut } from "./faces"

/** A dark window with filled circles on it: [x, y, radius, brightness]. */
function shot(
  width: number,
  height: number,
  circles: [number, number, number, number][]
): Bitmap {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const hit = circles.findLast(
        ([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r
      )
      data.fill(
        hit?.[3] ?? 20 + (x % 3),
        (y * width + x) * 4,
        (y * width + x) * 4 + 4
      )
    }
  return { data, width, height }
}
const pixel = (image: Bitmap | null, x: number, y: number) =>
  image && [...image.data.subarray((y * image.width + x) * 4).subarray(0, 4)]

describe("cutting out a face", () => {
  const area = { x: 10, y: 10, w: 80, h: 80 }

  it("takes the biggest thing there and leaves out what is behind it", () => {
    // Twice the points, a face with a dark eye in it, and an unread dot.
    const image = shot(200, 200, [
      [100, 100, 40, 200],
      [100, 100, 6, 20],
      [170, 30, 6, 250],
    ])
    const face = cutOut(image, area, 2)
    expect([face?.width, face?.height]).toEqual([81, 81])
    expect(pixel(face, 40, 40)).toEqual([20, 20, 20, 255])
    expect(pixel(face, 40, 10)).toEqual([200, 200, 200, 255])
    expect(pixel(face, 0, 0)).toEqual([0, 0, 0, 0])
  })

  it("fills the bite a badge takes out of a round one", () => {
    const image = shot(100, 100, [
      [50, 50, 30, 200],
      [70, 70, 10, 21],
    ])
    const face = cutOut(image, area, 1)
    expect(face?.width).toBe(61)
    expect(pixel(face, 48, 48)).toEqual([200, 200, 200, 255])
    expect(pixel(face, 0, 0)).toEqual([0, 0, 0, 0])
  })

  it("leaves a shape that was never round as it is", () => {
    const image = shot(100, 100, [
      [44, 50, 28, 200],
      [56, 50, 28, 200],
    ])
    const face = cutOut(image, area, 1)
    expect([face?.width, face?.height]).toEqual([69, 69])
    expect(pixel(face, 34, 3)?.[3]).toBe(0)
  })

  it("finds nothing where there is no face", () => {
    expect(cutOut(shot(100, 100, []), area, 1)).toBeNull()
    expect(cutOut(shot(100, 100, [[50, 50, 6, 200]]), area, 1)).toBeNull()
    expect(cutOut(shot(100, 100, []), { ...area, x: 95 }, 1)).toBeNull()
  })
})

it("falls back to the color of what is there", () => {
  const area = { x: 0, y: 0, w: 100, h: 50 }
  // A wide shape, which is no face to cut out, with a small green dot.
  const image = shot(100, 50, [])
  for (let i = 0; i < 100 * 50; i++) {
    const [x, y] = [i % 100, Math.floor(i / 100)]
    if (x > 5 && x < 95 && y > 14 && y < 40)
      image.data.set([200, 60, 90, 255], i * 4)
    if (x < 5 && y < 5) image.data.set([0, 255, 0, 255], i * 4)
  }
  expect(cutOut(image, area, 1)).toBeNull()
  const disc = colorDisc(image, area, 1)
  expect(pixel(disc, 32, 32)).toEqual([200, 60, 90, 255])
  expect(pixel(disc, 0, 0)).toEqual([0, 0, 0, 0])
  expect(colorDisc(shot(100, 50, []), area, 1)).toBeNull()
})

it("looks for faces above a tile's name and beside a row's", () => {
  const { rows } = readChats(grokElements(), GROK_WINDOW)
  const face = (name: string) => rows.find((row) => row.name === name)?.face
  // On the tile, above the name at 559.
  expect(face("Bot four")).toEqual({ x: 308, y: 458, w: 127, h: 99 })
  // A tile that doesn't say where its name is, and with none to go by.
  expect(face("Bot one")).toEqual({ x: 457, y: 146, w: 127, h: 99 })
  const bare = grokElements().filter(({ role }) => role === "AXButton")
  expect(readChats(bare, GROK_WINDOW).rows[0].face).toMatchObject({ w: 127 })
  // On the row, left of the name at 350.
  expect(face("Bot 7")).toEqual({ x: 273, y: 775, w: 73, h: 73 })
})
