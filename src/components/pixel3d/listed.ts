/**
 * How a Pixel stands in a list of agents. Every face is the same size and all
 * feet are on one line, so a tall hat reaches above the Pixel's own box rather
 * than making the whole Pixel smaller. The canvas is bigger than the box to
 * leave room for that. Sizes are in boxes.
 */
export const LISTED = {
  /** Across and down the canvas. */
  room: 1.35,
  /** How far the canvas goes on below the box. */
  below: 0.1,
}
