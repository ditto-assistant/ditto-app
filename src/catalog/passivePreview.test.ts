import { afterEach, expect, it, vi } from "vitest"
import { configurePassivePreview } from "./passivePreview"
const htmlFocus = HTMLElement.prototype.focus
const svgFocus = SVGElement.prototype.focus
afterEach(() => {
  HTMLElement.prototype.focus = htmlFocus
  SVGElement.prototype.focus = svgFocus
  window.history.replaceState(null, "", "/")
  document.body.replaceChildren()
  vi.restoreAllMocks()
})
it("blocks both HTML and SVG focus in passive previews", () => {
  const input = document.createElement("input")
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("tabindex", "0")
  document.body.append(input, svg)
  input.focus()
  window.history.replaceState(null, "", "/?passive=1")
  configurePassivePreview()
  svg.focus()
  expect(document.activeElement).toBe(input)
  expect(HTMLElement.prototype.focus).toBe(SVGElement.prototype.focus)
})
it("preserves normal focus outside passive mode", () => {
  configurePassivePreview()
  expect(HTMLElement.prototype.focus).toBe(htmlFocus)
  expect(SVGElement.prototype.focus).toBe(svgFocus)
})
