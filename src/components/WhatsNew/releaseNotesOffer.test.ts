import { beforeEach, describe, expect, it } from "vitest"
import {
  decideReleaseNotesOffer,
  replacePendingReleaseNotesVersion,
} from "./releaseNotesOffer"

const notesFor =
  (...versions: string[]) =>
  (version: string) =>
    versions.includes(version)

describe("decideReleaseNotesOffer", () => {
  it("offers notes immediately when the new version already has them", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: true,
        currentVersion: "2.1.0",
        pendingVersion: null,
        hasNotes: notesFor("2.1.0"),
      })
    ).toEqual({ offer: true, pendingVersion: null })
  })

  it("holds the offer when the release shipped before its notes", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: true,
        currentVersion: "2.1.0",
        pendingVersion: null,
        hasNotes: notesFor(),
      })
    ).toEqual({ offer: false, pendingVersion: "2.1.0" })
  })

  it("offers held notes once a later load has them", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: false,
        currentVersion: "2.1.0",
        pendingVersion: "2.1.0",
        hasNotes: notesFor("2.1.0"),
      })
    ).toEqual({ offer: true, pendingVersion: null })
  })

  it("keeps waiting while the notes are still missing", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: false,
        currentVersion: "2.1.0",
        pendingVersion: "2.1.0",
        hasNotes: notesFor(),
      })
    ).toEqual({ offer: false, pendingVersion: "2.1.0" })
  })

  it("drops a pending version that a newer install superseded", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: false,
        currentVersion: "2.2.0",
        pendingVersion: "2.1.0",
        hasNotes: notesFor("2.1.0", "2.2.0"),
      })
    ).toEqual({ offer: false, pendingVersion: null })
  })

  it("keeps a newer pending version when an older tab loads", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: false,
        currentVersion: "2.9.0",
        pendingVersion: "2.10.0",
        hasNotes: notesFor("2.9.0"),
      })
    ).toEqual({ offer: false, pendingVersion: "2.10.0" })
  })

  it("does nothing on an ordinary load", () => {
    expect(
      decideReleaseNotesOffer({
        justUpdated: false,
        currentVersion: "2.1.0",
        pendingVersion: null,
        hasNotes: notesFor("2.1.0"),
      })
    ).toEqual({ offer: false, pendingVersion: null })
  })
})

describe("replacePendingReleaseNotesVersion", () => {
  const KEY = "whats-new-pending-version"
  beforeEach(() => localStorage.clear())

  it("replaces the value the decision was based on", () => {
    localStorage.setItem(KEY, "2.2.0")
    replacePendingReleaseNotesVersion("2.2.0", null)
    expect(localStorage.getItem(KEY)).toBeNull()
    replacePendingReleaseNotesVersion(null, "2.3.0")
    expect(localStorage.getItem(KEY)).toBe("2.3.0")
  })

  it("leaves a version another tab stored in the meantime", () => {
    localStorage.setItem(KEY, "2.3.0")
    replacePendingReleaseNotesVersion("2.2.0", null)
    expect(localStorage.getItem(KEY)).toBe("2.3.0")
    replacePendingReleaseNotesVersion(null, "2.2.0")
    expect(localStorage.getItem(KEY)).toBe("2.3.0")
  })
})
