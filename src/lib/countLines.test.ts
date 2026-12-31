import { expect, it } from "vitest"
import { countLines } from "./countLines"

it.each([
  ["", 0],
  ["a", 1],
  ["a,b\n1,2\n3,4", 3],
  ["a,b\n1,2\n3,4\n", 3],
  ["a,b\r\n1,2\r\n", 2],
  ["a\n\n", 2],
])("counts the lines of %j", (content, lines) => {
  expect(countLines(content)).toBe(lines)
})
