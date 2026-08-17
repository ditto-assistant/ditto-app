import { describe, expect, it } from "vitest"
import {
  artifactFileType,
  collectDroppedArtifactFiles,
} from "@/lib/artifactDrop"

type TestEntry = {
  isFile: boolean
  isDirectory: boolean
  name: string
  file?: (success: (file: File) => void) => void
  createReader?: () => {
    readEntries: (success: (entries: TestEntry[]) => void) => void
  }
}

const fileEntry = (name: string, contents = name): TestEntry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (success) => success(new File([contents], name)),
})

const directoryEntry = (name: string, batches: TestEntry[][]): TestEntry => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader: () => ({
    readEntries: (success) => success(batches.shift() ?? []),
  }),
})

describe("collectDroppedArtifactFiles", () => {
  it("walks nested folders and reads every directory batch", async () => {
    const nested = directoryEntry("images", [[fileEntry("logo.png")], []])
    const root = directoryEntry("launch", [
      [fileEntry("README.md")],
      [nested],
      [],
    ])

    const result = await collectDroppedArtifactFiles({
      items: [
        {
          kind: "file",
          webkitGetAsEntry: () => root,
        },
      ] as unknown as DataTransferItemList,
      files: [] as unknown as FileList,
    })

    expect(result.map((item) => item.path)).toEqual([
      "launch/README.md",
      "launch/images/logo.png",
    ])
  })

  it("falls back to FileList and preserves webkitRelativePath", async () => {
    const file = new File(["hello"], "notes.md") as File & {
      webkitRelativePath: string
    }
    Object.defineProperty(file, "webkitRelativePath", {
      value: "project/docs/notes.md",
    })

    const result = await collectDroppedArtifactFiles({
      items: [] as unknown as DataTransferItemList,
      files: [file] as unknown as FileList,
    })

    expect(result).toEqual([{ file, path: "project/docs/notes.md" }])
  })
})

describe("artifactFileType", () => {
  it("normalizes common extensions and falls back safely", () => {
    expect(artifactFileType(new File([], "photo.JPG"), "photo.JPG")).toBe(
      "jpeg"
    )
    expect(artifactFileType(new File([], "README.md"), "README.md")).toBe(
      "markdown"
    )
    expect(
      artifactFileType(new File([], "archive.weird"), "archive.weird")
    ).toBe("unknown")
  })
})
