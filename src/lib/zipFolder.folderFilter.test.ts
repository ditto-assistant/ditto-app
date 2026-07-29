import { describe, expect, it } from "vitest"
import {
  filterFolderFiles,
  filterNoteFiles,
  NOTE_EXTENSIONS,
  TRANSCRIPT_EXTENSIONS,
} from "./zipFolder"

/** Builds a File whose webkitRelativePath is set, as a folder pick produces. */
function fileAt(path: string, size = 10): File {
  const f = new File(["x".repeat(size)], path.split("/").pop() ?? path)
  Object.defineProperty(f, "webkitRelativePath", { value: path })
  return f
}

const paths = (files: File[]) =>
  files.map((f) => (f as File & { webkitRelativePath: string }).webkitRelativePath)

describe("filterFolderFiles: transcripts", () => {
  // The shape a user actually picks: ~/.claude/projects, several project
  // folders deep, each holding one .jsonl per session.
  it("keeps every transcript across nested project folders", () => {
    const picked = [
      fileAt("projects/-home-me-backend/a1.jsonl"),
      fileAt("projects/-home-me-backend/a2.jsonl"),
      fileAt("projects/-home-me-ditto-app/b1.jsonl"),
      fileAt("projects/-home-me-ditto-app/nested/deeper/b2.jsonl"),
    ]
    const kept = filterFolderFiles(picked, {
      extensions: TRANSCRIPT_EXTENSIONS,
      allowHidden: true,
    })
    expect(paths(kept)).toHaveLength(4)
  })

  // The trap that made this necessary: Claude Code's data lives in a
  // dot-directory, so the notes-vault rule would discard the entire pick.
  it("keeps transcripts under a dot-directory when allowHidden is set", () => {
    const picked = [fileAt(".claude/projects/app/a1.jsonl")]
    expect(
      filterFolderFiles(picked, {
        extensions: TRANSCRIPT_EXTENSIONS,
        allowHidden: true,
      })
    ).toHaveLength(1)
    // Without the flag it is dropped — which is what used to happen.
    expect(
      filterFolderFiles(picked, { extensions: TRANSCRIPT_EXTENSIONS })
    ).toHaveLength(0)
  })

  // A project folder carries sidecars; only transcripts should be uploaded.
  it("drops non-transcript sidecars", () => {
    const picked = [
      fileAt("projects/app/a1.jsonl"),
      fileAt("projects/app/todos.json"),
      fileAt("projects/app/notes.md"),
      fileAt("projects/app/.DS_Store"),
    ]
    const kept = filterFolderFiles(picked, {
      extensions: TRANSCRIPT_EXTENSIONS,
      allowHidden: true,
    })
    expect(paths(kept)).toEqual(["projects/app/a1.jsonl"])
  })

  // A Finder-made selection shadows each file with a `._` resource fork, which
  // shares the extension and would otherwise double every entry.
  it("drops macOS resource forks even when hidden paths are allowed", () => {
    const picked = [
      fileAt("projects/app/a1.jsonl"),
      fileAt("projects/app/._a1.jsonl"),
    ]
    const kept = filterFolderFiles(picked, {
      extensions: TRANSCRIPT_EXTENSIONS,
      allowHidden: true,
    })
    expect(paths(kept)).toEqual(["projects/app/a1.jsonl"])
  })
})

describe("filterFolderFiles: notes (unchanged behaviour)", () => {
  // filterNoteFiles is now a wrapper; the vault rules must not have shifted.
  it("still skips app-state dot-directories in a vault", () => {
    const picked = [
      fileAt("vault/note.md"),
      fileAt("vault/.obsidian/config.md"),
      fileAt("vault/.trash/old.md"),
      fileAt("vault/image.png"),
    ]
    expect(paths(filterNoteFiles(picked))).toEqual(["vault/note.md"])
  })

  it("keeps every note extension", () => {
    const picked = NOTE_EXTENSIONS.map((ext, i) => fileAt(`vault/n${i}${ext}`))
    expect(filterNoteFiles(picked)).toHaveLength(NOTE_EXTENSIONS.length)
  })

  it("matches extensions case-insensitively", () => {
    expect(filterNoteFiles([fileAt("vault/NOTE.MD")])).toHaveLength(1)
  })
})
