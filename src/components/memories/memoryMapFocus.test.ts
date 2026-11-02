import { afterEach, expect, it } from "vitest"
import { restoreMemoryMapFocus } from "./memoryMapFocus"
afterEach(() => {
  document.body.replaceChildren()
})
it("restores a connected row or the active view control after list rows disappear", () => {
  const row = document.createElement("button")
  const list = document.createElement("button")
  const map = document.createElement("button")
  document.body.append(row, list, map)
  restoreMemoryMapFocus("list", row, list, map)
  expect(document.activeElement).toBe(row)
  row.remove()
  restoreMemoryMapFocus("map", row, list, map)
  expect(document.activeElement).toBe(map)
  restoreMemoryMapFocus("list", row, list, map)
  expect(document.activeElement).toBe(list)
})
