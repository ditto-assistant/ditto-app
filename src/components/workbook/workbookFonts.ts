import type { Font } from "exceljs"

const DEFAULT_FONT = "Arial"
const SERIF = /georgia|times|cambria|garamond|palatino|book antiqua/i
const MONOSPACE = /courier|consolas|menlo|mono/i

/**
 * The font a cell shows in. Saving to .xlsx gives a cell with a number format
 * the file's own default, Calibri from the theme, while plain cells have none.
 * Both mean that nobody chose a font.
 */
export function cellFontName(font: Partial<Font> | undefined): string {
  if (!font?.name) return DEFAULT_FONT
  return font.scheme === "minor" && font.name === "Calibri"
    ? DEFAULT_FONT
    : font.name
}

/** A CSS font family that falls back to a similar font when one is missing. */
export function cellFontStack(font: Partial<Font> | undefined): string {
  const name = cellFontName(font)
  const fallback = MONOSPACE.test(name)
    ? '"Courier New", monospace'
    : SERIF.test(name) && !/sans/i.test(name)
      ? '"Times New Roman", serif'
      : "Arial, sans-serif"
  return `"${name.replace(/["\\]/g, "")}", ${fallback}`
}
