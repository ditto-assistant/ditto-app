import { describe, expect, it } from "vitest"
import { filterNoteFiles, zipFilesToFile } from "./zipFolder"
import { strFromU8, unzipSync } from "fflate"

function fileAt(path: string, body = "x"): File {
  const file = new File([body], path.split("/").pop() || path, {
    type: "text/markdown",
  })
  Object.defineProperty(file, "webkitRelativePath", { value: path })
  return file
}

describe("filterNoteFiles", () => {
  it("keeps markdown/text notes and drops everything else", () => {
    const files = [
      fileAt("Vault/Daily/2026-01-01.md"),
      fileAt("Vault/ideas.txt"),
      fileAt("Vault/notes.markdown"),
      fileAt("Vault/image.png"),
      fileAt("Vault/data.json"),
    ]
    const kept = filterNoteFiles(files).map(
      (f) => (f as File & { webkitRelativePath: string }).webkitRelativePath
    )
    expect(kept).toEqual([
      "Vault/Daily/2026-01-01.md",
      "Vault/ideas.txt",
      "Vault/notes.markdown",
    ])
  })

  it("keeps Claude JSON exports and JSONL sessions when selected, without adding unrelated files", () => {
    const files = [
      fileAt("Export/conversations.json"),
      fileAt("Project/session.jsonl"),
      fileAt("Project/.env"),
      fileAt("Project/cache.db"),
      fileAt("Project/.git/data.json"),
    ]
    expect(
      filterNoteFiles(files, [".json", ".jsonl"]).map((f) => f.name)
    ).toEqual(["conversations.json", "session.jsonl"])
    expect(filterNoteFiles(files)).toEqual([])
  })

  it("skips hidden paths like .obsidian and .git", () => {
    const files = [
      fileAt("Vault/.obsidian/workspace.json"),
      fileAt("Vault/.trash/old.md"),
      fileAt("Vault/.git/config"),
      fileAt("Vault/keep.md"),
    ]
    const kept = filterNoteFiles(files).map(
      (f) => (f as File & { webkitRelativePath: string }).webkitRelativePath
    )
    expect(kept).toEqual(["Vault/keep.md"])
  })
})

describe("zipFilesToFile", () => {
  it("produces a zip preserving relative paths and content", async () => {
    const files = [
      fileAt("Vault/a.md", "# A\n\nfirst"),
      fileAt("Vault/sub/b.md", "# B\n\nsecond"),
    ]
    const zip = await zipFilesToFile(files, "vault.zip")
    expect(zip.name).toBe("vault.zip")
    expect(zip.type).toBe("application/zip")

    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(Object.keys(entries).sort()).toEqual([
      "Vault/a.md",
      "Vault/sub/b.md",
    ])
    expect(strFromU8(entries["Vault/sub/b.md"])).toBe("# B\n\nsecond")
  })
})
