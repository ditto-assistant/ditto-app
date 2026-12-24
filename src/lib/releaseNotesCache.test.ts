import { describe, expect, it } from "vitest"
import {
  releaseNotesChunkFileName,
  releaseNotesPrecache,
} from "../../scripts/build/release-notes-cache"

describe("release note build caching", () => {
  it("separates actual note modules from unrelated semver-named modules", () => {
    expect(
      releaseNotesChunkFileName(
        "/repo/src/components/WhatsNew/versions/2.5.2.json"
      )
    ).toBe("assets/release-notes/[name]-[hash].js")
    for (const moduleId of [
      "/repo/src/locales/en.json",
      "/repo/src/other/2.5.2.json",
      "/repo/src/components/WhatsNew/versions/schema.ts",
      null,
    ]) {
      expect(releaseNotesChunkFileName(moduleId)).toBe(
        "assets/[name]-[hash].js"
      )
    }
  })

  it("precaches the current note and shell while leaving the archive on demand", () => {
    const shell = { url: "assets/main-hash.js", revision: null }
    const current = {
      url: "assets/release-notes/2.5.2-current.js",
      revision: null,
    }
    expect(
      releaseNotesPrecache(
        [
          shell,
          current,
          { url: "assets/release-notes/2.5.1-old.js", revision: null },
          { url: "assets/release-notes/2.5.20-other.js", revision: null },
          { url: "assets/release-notes/0.11.54-oldest.js", revision: null },
        ],
        "2.5.2"
      )
    ).toEqual([shell, current])
  })

  it("keeps the shell when the installed version has no published note yet", () => {
    const shell = { url: "index.html" }
    expect(
      releaseNotesPrecache(
        [shell, { url: "assets/release-notes/2.5.2-previous.js" }],
        "2.5.3"
      )
    ).toEqual([shell])
  })
})
