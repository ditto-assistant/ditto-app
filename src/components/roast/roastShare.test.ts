import { describe, expect, it } from "vitest"
import type { RoastResult } from "@/api/roast"
import { shareCardModel, wrapText } from "./roastShare"
import { defaultRoastLanguage } from "@/api/roast"

const result: RoastResult = {
  intensity: "spicy",
  language: "ar",
  sampled: 36,
  withheld: 2,
  dropped: 1,
  generatedAt: "2026-11-13T00:00:00.000Z",
  jabs: [
    {
      n: 1,
      text: "Jab one",
      receipts: [
        {
          pairId: "p1",
          date: "2026-03-09T21:40:00.000Z",
          source: "telegram",
          snippet: "Give me twelve new names for the Pro tier.",
        },
      ],
    },
  ],
}

const labels = {
  title: "Roasted by Ditto",
  intensity: "Spicy",
  receipt: "Receipt",
  redacted: "Redacted",
  footer: "heyditto.ai",
  sourceName: (k: string) => k.toUpperCase(),
  formatDate: (iso: string) => iso.slice(0, 10),
}

describe("share card", () => {
  it("redacts snippet text by default and keeps dates and sources", () => {
    const model = shareCardModel(result, labels, false)
    const receipt = model.jabs[0]!.receipts[0]!
    expect(receipt.snippet).toBeNull()
    expect(receipt.label).toBe("Receipt · 2026-03-09 · TELEGRAM")
    expect(JSON.stringify(model)).not.toContain("twelve new names")
    expect(model.rtl).toBe(true)
  })

  it("shows snippets only when asked", () => {
    const model = shareCardModel(result, labels, true)
    expect(model.jabs[0]!.receipts[0]!.snippet).toContain("twelve new names")
  })

  it("wraps by word and breaks long CJK runs by character", () => {
    const measure = (s: string) => s.length * 10
    expect(wrapText(measure, "one two three four", 90)).toEqual([
      "one two",
      "three",
      "four",
    ])
    expect(wrapText(measure, "あいうえおかきくけこ", 40)).toEqual([
      "あいうえ",
      "おかきく",
      "けこ",
    ])
  })

  it("defaults the roast language from the app locale", () => {
    expect(defaultRoastLanguage("pt-BR")).toBe("pt-BR")
    expect(defaultRoastLanguage("pt")).toBe("pt-BR")
    expect(defaultRoastLanguage("ko")).toBe("ko")
    expect(defaultRoastLanguage("de")).toBe("en")
  })
})
