import { describe, expect, it } from "vitest"
import {
  type ArtifactEditSnapshot,
  canRedoArtifactEdit,
  canUndoArtifactEdit,
  clearArtifactEditRedo,
  createArtifactConflictReloadHistory,
  createArtifactEditHistory,
  pushArtifactEditSnapshot,
  redoArtifactEdit,
  undoArtifactEdit,
} from "@/lib/artifactEditHistory"

const snapshot = (
  overrides: Partial<ArtifactEditSnapshot> = {}
): ArtifactEditSnapshot => ({
  artifactId: "artifact-1",
  title: "Doc",
  path: "docs/doc.md",
  content: "one",
  ...overrides,
})

describe("artifactEditHistory", () => {
  it("undoes and redoes committed snapshots", () => {
    const initial = snapshot()
    const edited = snapshot({ content: "two" })
    let history = createArtifactEditHistory(initial)

    history = pushArtifactEditSnapshot(history, edited)
    expect(canUndoArtifactEdit(history, edited)).toBe(true)

    history = undoArtifactEdit(history, edited)
    expect(history.current).toEqual(initial)
    expect(canRedoArtifactEdit(history)).toBe(true)

    history = redoArtifactEdit(history)
    expect(history.current).toEqual(edited)
    expect(canRedoArtifactEdit(history)).toBe(false)
  })

  it("captures an uncommitted active edit as redo when undoing", () => {
    const initial = snapshot()
    const active = snapshot({ content: "typed but not committed" })
    let history = createArtifactEditHistory(initial)

    expect(canUndoArtifactEdit(history, active)).toBe(true)
    history = undoArtifactEdit(history, active)

    expect(history.current).toEqual(initial)
    expect(history.future[0]).toEqual(active)
  })

  it("clears redo after a new user edit", () => {
    const initial = snapshot()
    const edited = snapshot({ content: "two" })
    const replacement = snapshot({ content: "three" })
    let history = createArtifactEditHistory(initial)

    history = pushArtifactEditSnapshot(history, edited)
    history = undoArtifactEdit(history, edited)
    expect(canRedoArtifactEdit(history)).toBe(true)

    history = clearArtifactEditRedo(history)
    history = pushArtifactEditSnapshot(history, replacement)
    expect(history.current).toEqual(replacement)
    expect(canRedoArtifactEdit(history)).toBe(false)
  })

  it("starts a new history when the artifact changes", () => {
    const initial = snapshot()
    const otherArtifact = snapshot({
      artifactId: "artifact-2",
      path: "docs/other.md",
      content: "other",
    })

    const history = pushArtifactEditSnapshot(
      createArtifactEditHistory(initial),
      otherArtifact
    )

    expect(history.current).toEqual(otherArtifact)
    expect(history.past).toEqual([])
    expect(history.future).toEqual([])
  })

  it("keeps a conflicted local draft recoverable after loading the saved version", () => {
    const local = snapshot({ content: "my unsaved edits" })
    const authoritative = snapshot({ content: "saved by another editor" })

    let history = createArtifactConflictReloadHistory(authoritative, local)
    expect(history.current).toEqual(authoritative)
    expect(canRedoArtifactEdit(history)).toBe(true)

    history = redoArtifactEdit(history)
    expect(history.current).toEqual(local)
  })

  it("does not duplicate the redo head when undoing the same uncommitted active edit twice", () => {
    const initial = snapshot({ content: "v1" })
    const dirty = snapshot({ content: "dirty" })
    let history = createArtifactEditHistory(initial, 2)

    history = undoArtifactEdit(history, dirty)
    history = undoArtifactEdit(history, dirty)
    expect(history.future).toEqual([dirty])

    history = redoArtifactEdit(history)
    expect(history.current).toEqual(dirty)
    expect(history.future).toEqual([])
  })
})
