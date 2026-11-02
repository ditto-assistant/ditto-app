import type { PDFFont } from "pdf-lib"

export const recoveryKitDesigns = [
  "tide",
  "parchment",
  "carbon",
  "vermilion",
] as const
export type RecoveryKitDesign = (typeof recoveryKitDesigns)[number]

/** Measure the entire secret; never wrap, truncate, or insert whitespace. */
export function recoveryCodeFontSize(
  code: string,
  font: PDFFont,
  width: number
): number {
  const size = Math.min(10, width / font.widthOfTextAtSize(code, 1))
  if (!Number.isFinite(size) || size < 8)
    throw new Error("Recovery code cannot fit legibly")
  return size
}

export interface RecoveryKitAssets {
  regular: Uint8Array
  medium: Uint8Array
  bold: Uint8Array
}

/** Static, same-origin brand assets only. Recovery material never enters a URL. */
export async function loadRecoveryKitAssets(): Promise<RecoveryKitAssets> {
  const load = async (face: string): Promise<Uint8Array> => {
    const response = await fetch(
      `/assets/brand-kit/fonts/print/DittoDisplay31-${face}.ttf`
    )
    if (!response.ok) throw new Error("Recovery kit font unavailable")
    return new Uint8Array(await response.arrayBuffer())
  }
  const [regular, medium, bold] = await Promise.all([
    load("Regular"),
    load("Medium"),
    load("Bold"),
  ])
  return { regular, medium, bold }
}
