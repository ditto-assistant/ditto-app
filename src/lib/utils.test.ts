import { describe, expect, it } from "vitest"
import {
  getEffectiveFileType,
  inferMimeTypeFromFilename,
  isAudioFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  isWordFile,
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_MB,
  validateFileSize,
  validateFileSizeCallback,
} from "./utils"

describe("validateFileSize", () => {
  describe("valid file sizes", () => {
    it("accepts files smaller than the limit", () => {
      const file = new File(["content"], "test.txt", { type: "text/plain" })
      // Mock a smaller file size
      Object.defineProperty(file, "size", { value: 1024, writable: false })

      expect(validateFileSize(file, false)).toBe(true)
    })

    it("accepts files exactly at the limit", () => {
      const file = new File(["content"], "test.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(true)
    })

    it("accepts files just under the limit", () => {
      const file = new File(["content"], "test.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES - 1,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(true)
    })
  })

  describe("invalid file sizes", () => {
    it("rejects files larger than the limit", () => {
      const file = new File(["content"], "test.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES + 1,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(false)
    })

    it("rejects files significantly larger than the limit", () => {
      const file = new File(["content"], "huge.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES * 2,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(false)
    })
  })

  describe("toast behavior", () => {
    it("does not show toast when showToast is false", () => {
      const file = new File(["content"], "test.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES + 1,
        writable: false,
      })

      // Should not throw or call toast
      expect(() => validateFileSize(file, false)).not.toThrow()
      expect(validateFileSize(file, false)).toBe(false)
    })

    it("does not throw when showToast is true", () => {
      const file = new File(["content"], "large-file.txt", {
        type: "text/plain",
      })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES + 1,
        writable: false,
      })

      // Should not throw even when toast would be shown
      expect(() => validateFileSize(file, true)).not.toThrow()
      expect(validateFileSize(file, true)).toBe(false)
    })
  })

  describe("file name in error message", () => {
    it("handles files with special characters in name", () => {
      const file = new File(["content"], "file with spaces.txt", {
        type: "text/plain",
      })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES + 1,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(false)
    })

    it("handles files with unicode characters in name", () => {
      const file = new File(["content"], "файл.txt", { type: "text/plain" })
      Object.defineProperty(file, "size", {
        value: MAX_FILE_SIZE_BYTES + 1,
        writable: false,
      })

      expect(validateFileSize(file, false)).toBe(false)
    })
  })
})

describe("validateFileSizeCallback", () => {
  it("works as a filter callback", () => {
    const smallFile = new File(["small"], "small.txt", { type: "text/plain" })
    Object.defineProperty(smallFile, "size", { value: 1024, writable: false })

    const largeFile = new File(["large"], "large.txt", { type: "text/plain" })
    Object.defineProperty(largeFile, "size", {
      value: MAX_FILE_SIZE_BYTES + 1,
      writable: false,
    })

    const files = [smallFile, largeFile]
    const validFiles = files.filter(validateFileSizeCallback)

    expect(validFiles).toHaveLength(1)
    expect(validFiles[0]).toBe(smallFile)
  })

  it("filters multiple files correctly", () => {
    const files = [
      new File(["1"], "1.txt", { type: "text/plain" }),
      new File(["2"], "2.txt", { type: "text/plain" }),
      new File(["3"], "3.txt", { type: "text/plain" }),
    ]

    // Set sizes: valid, invalid, valid
    Object.defineProperty(files[0], "size", { value: 1024, writable: false })
    Object.defineProperty(files[1], "size", {
      value: MAX_FILE_SIZE_BYTES + 1,
      writable: false,
    })
    Object.defineProperty(files[2], "size", { value: 2048, writable: false })

    const validFiles = files.filter(validateFileSizeCallback)

    expect(validFiles).toHaveLength(2)
    expect(validFiles[0]).toBe(files[0])
    expect(validFiles[1]).toBe(files[2])
  })
})

describe("MAX_FILE_SIZE constants", () => {
  it("has correct byte value", () => {
    expect(MAX_FILE_SIZE_BYTES).toBe(25 * 1024 * 1024) // 25MB
  })

  it("has correct MB value", () => {
    expect(MAX_FILE_SIZE_MB).toBe(25)
  })

  it("constants are consistent", () => {
    expect(MAX_FILE_SIZE_BYTES).toBe(MAX_FILE_SIZE_MB * 1024 * 1024)
  })
})

describe("file type helpers", () => {
  it("infers png MIME type from filename", () => {
    expect(inferMimeTypeFromFilename("Screenshot_20260325-114422.png")).toBe(
      "image/png"
    )
  })

  it("returns null for filenames without a known extension", () => {
    expect(inferMimeTypeFromFilename("attachment")).toBeNull()
  })

  it("falls back to filename when file type is empty", () => {
    const file = new File(["image"], "Screenshot_20260325-114422.png", {
      type: "",
    })

    expect(getEffectiveFileType(file)).toBe("image/png")
    expect(isImageFile(file)).toBe(true)
  })

  it("falls back to filename when file type is application/octet-stream", () => {
    const file = new File(["image"], "Screenshot_20260325-114422.png", {
      type: "application/octet-stream",
    })

    expect(getEffectiveFileType(file)).toBe("image/png")
    expect(isImageFile(file)).toBe(true)
  })

  it("falls back to filename when file type is a wildcard MIME", () => {
    const file = new File(["image"], "Screenshot_20260325-114422.png", {
      type: "image/*",
    })

    expect(getEffectiveFileType(file)).toBe("image/png")
    expect(isImageFile(file)).toBe(true)
  })

  it("detects PDFs by filename when MIME type is missing", () => {
    const file = new File(["pdf"], "doc.pdf", { type: "" })

    expect(isPDFFile(file)).toBe(true)
  })

  it("detects Word documents by filename when MIME type is missing", () => {
    const file = new File(["docx"], "proposal.docx", { type: "" })

    expect(getEffectiveFileType(file)).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    expect(isWordFile(file)).toBe(true)
  })

  it("detects Word documents by MIME type", () => {
    const file = new File(["doc"], "proposal", {
      type: "application/msword",
    })

    expect(isWordFile(file)).toBe(true)
  })

  it("detects Markdown files by filename when MIME type is missing", () => {
    const file = new File(["# Notes"], "notes.md", { type: "" })

    expect(getEffectiveFileType(file)).toBe("text/markdown")
    expect(isMarkdownFile(file)).toBe(true)
  })

  it("detects Markdown files by MIME type", () => {
    const file = new File(["# Notes"], "notes", { type: "text/x-markdown" })

    expect(isMarkdownFile(file)).toBe(true)
  })

  it("detects audio files by filename when MIME type is missing", () => {
    const file = new File(["audio"], "voice-note.m4a", { type: "" })

    expect(isAudioFile(file)).toBe(true)
  })
})
