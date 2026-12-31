import { expect, it } from "vitest"
import { type Field, findKnown, knownField, parseFrame } from "./messageField"

const field = (more: Partial<Field> = {}): Field => ({
  token: "s1:1",
  role: "AXTextArea",
  label: "",
  id: "composer",
  focused: false,
  at: { x: 0.3, y: 0.9, w: 0.5, h: 0.05 },
  value: "",
  name: "",
  ...more,
})

it("knows a box without a label by its id as well as its place", () => {
  const known = knownField(field())
  expect(findKnown([field({ token: "s2:1" })], known)?.token).toBe("s2:1")
  expect(findKnown([field({ id: "other" })], known)).toBeNull()
  // Not every app gives its boxes an id.
  const plain = field({ id: "" })
  expect(findKnown([plain], knownField(plain))).toBe(plain)
  // A label is enough on its own.
  const labelled = knownField(field({ label: "message" }))
  const renamed = field({ label: "message", id: "other" })
  expect(findKnown([renamed], labelled)).toBe(renamed)
})

it("refuses a frame with a number missing", () => {
  const frame = { x: 0, y: "4", width: 10, height: 20 }
  expect(parseFrame(frame)).toEqual({ x: 0, y: 4, w: 10, h: 20 })
  for (const x of [null, "", " ", undefined, true, "a"])
    expect(parseFrame({ ...frame, x })).toBeNull()
})
