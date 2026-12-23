import { describe, expect, it } from "vitest"
import { getSpeechLanguages } from "./speechLanguages"

describe("getSpeechLanguages", () => {
  it("puts a picked app language first, then browser languages, deduped to base codes", () => {
    expect(
      getSpeechLanguages(
        { language: "en-US", languages: ["en-US", "es-MX", "en"] },
        "de",
        "de"
      )
    ).toEqual(["de", "en", "es"])
  })

  it("falls back to the browser language order without a picked locale", () => {
    expect(
      getSpeechLanguages(
        { language: "pt-BR", languages: ["pt-BR", "en"] },
        null,
        "en"
      )
    ).toEqual(["pt", "en"])
  })

  it("ignores malformed tags and caps the list", () => {
    expect(
      getSpeechLanguages(
        {
          language: "x",
          languages: ["", "zz-top-1", "english", "fr", "it", "ja", "ko", "nl"],
        },
        null,
        null
      )
    ).toEqual(["zz", "fr", "it", "ja", "ko"])
  })

  it("returns an empty list when nothing is known", () => {
    expect(
      getSpeechLanguages({ language: "", languages: [] }, null, null)
    ).toEqual([])
  })
})
