import { describe, expect, it } from "vitest"
import { calculateDocumentPageBreaks } from "./documentEditorPagination"

describe("document editor pagination", () => {
  it("moves a block to the next page when it would split across the page edge", () => {
    expect(
      calculateDocumentPageBreaks(
        [
          { pos: 1, top: 0, height: 540 },
          { pos: 20, top: 540, height: 300 },
          { pos: 34, top: 840, height: 40 },
        ],
        800,
        28
      )
    ).toEqual([{ pos: 20, fillHeight: 260, gapHeight: 28 }])
  })

  it("does not add a break at a page start or split a block larger than a page", () => {
    expect(
      calculateDocumentPageBreaks(
        [
          { pos: 1, top: 0, height: 900 },
          { pos: 10, top: 800, height: 250 },
          { pos: 30, top: 1500, height: 160 },
        ],
        800
      )
    ).toEqual([
      { pos: 10, fillHeight: 0, gapHeight: 28 },
      { pos: 30, fillHeight: 100, gapHeight: 28 },
    ])
  })

  it("continues pagination inside a block that spans multiple pages", () => {
    expect(
      calculateDocumentPageBreaks(
        [
          {
            pos: 1,
            top: 0,
            height: 1800,
            splitPoints: [
              { pos: 2, top: 0, height: 24 },
              { pos: 10, top: 780, height: 24 },
              { pos: 20, top: 900, height: 24 },
              { pos: 30, top: 1580, height: 24 },
            ],
          },
        ],
        800,
        28
      )
    ).toEqual([
      { pos: 10, fillHeight: 20, gapHeight: 28 },
      { pos: 30, fillHeight: 0, gapHeight: 28 },
    ])
  })

  it("keeps later pages evenly spaced after breaks inside the same block", () => {
    expect(
      calculateDocumentPageBreaks(
        [
          {
            pos: 1,
            top: 0,
            height: 1800,
            splitPoints: [
              { pos: 10, top: 828, height: 24 },
              { pos: 20, top: 948, height: 24 },
              { pos: 30, top: 1628, height: 24 },
            ],
          },
        ],
        800,
        28,
        800,
        [{ pos: 10, fillHeight: 20, gapHeight: 28 }]
      )
    ).toEqual([
      { pos: 10, fillHeight: 20, gapHeight: 28 },
      { pos: 30, fillHeight: 0, gapHeight: 28 },
    ])
  })

  it("uses the full page height while respecting the printable content area", () => {
    expect(
      calculateDocumentPageBreaks(
        [
          {
            pos: 1,
            top: 0,
            height: 1500,
            splitPoints: [
              { pos: 10, top: 680, height: 24 },
              { pos: 20, top: 900, height: 24 },
              { pos: 30, top: 1380, height: 24 },
            ],
          },
        ],
        800,
        28,
        700
      )
    ).toEqual([
      { pos: 10, fillHeight: 120, gapHeight: 28 },
      { pos: 30, fillHeight: 100, gapHeight: 28 },
    ])
  })

  it("returns no breaks when page measurements are unavailable", () => {
    expect(calculateDocumentPageBreaks([], 0)).toEqual([])
    expect(
      calculateDocumentPageBreaks(
        [{ pos: 2, top: 500, height: 120 }],
        Number.NaN
      )
    ).toEqual([])
  })
})
