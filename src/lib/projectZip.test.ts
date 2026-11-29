import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"

const { fetchAgentArtifactContentMock } = vi.hoisted(() => ({
  fetchAgentArtifactContentMock: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: fetchAgentArtifactContentMock,
}))

import {
  crc32,
  createZip,
  isBinaryContentType,
  resolveArtifactBytes,
  stripProjectFileWrapper,
  unwrapFencedContent,
} from "./projectZip"

beforeEach(() => {
  fetchAgentArtifactContentMock.mockReset()
})

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Minimal STORE-only ZIP reader for verifying round-trips in tests. */
function readZip(zip: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const files = new Map<string, Uint8Array>()
  let offset = 0
  while (
    offset + 4 <= zip.length &&
    view.getUint32(offset, true) === 0x04034b50
  ) {
    const compressedSize = view.getUint32(offset + 18, true)
    const nameLength = view.getUint16(offset + 26, true)
    const extraLength = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLength))
    const dataStart = nameStart + nameLength + extraLength
    files.set(name, zip.subarray(dataStart, dataStart + compressedSize))
    offset = dataStart + compressedSize
  }
  return files
}

describe("crc32", () => {
  it("matches the canonical check value", () => {
    expect(crc32(encoder.encode("123456789"))).toBe(0xcbf43926)
  })

  it("is 0 for empty input", () => {
    expect(crc32(new Uint8Array())).toBe(0)
  })
})

describe("createZip", () => {
  it("round-trips text and binary entries with folder structure", () => {
    const html = encoder.encode("<html><body>Hi 👋</body></html>")
    const binary = new Uint8Array([0, 1, 2, 255, 254, 128])
    const zip = createZip([
      { name: "app/index.html", data: html },
      { name: "app/assets/logo.bin", data: binary },
    ])

    expect(zip[0]).toBe(0x50) // "PK" local file header signature
    expect(zip[1]).toBe(0x4b)

    const files = readZip(zip)
    expect([...files.keys()]).toEqual(["app/index.html", "app/assets/logo.bin"])
    expect(decoder.decode(files.get("app/index.html"))).toBe(
      "<html><body>Hi 👋</body></html>"
    )
    expect([...files.get("app/assets/logo.bin")!]).toEqual([...binary])
  })

  it("produces an end-of-central-directory record with the right entry count", () => {
    const zip = createZip([
      { name: "a.txt", data: encoder.encode("a") },
      { name: "b.txt", data: encoder.encode("b") },
    ])
    // EOCD is the last 22 bytes; signature 0x06054b50, total entries at +10.
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const eocd = zip.length - 22
    expect(view.getUint32(eocd, true)).toBe(0x06054b50)
    expect(view.getUint16(eocd + 10, true)).toBe(2)
  })
})

describe("stripProjectFileWrapper", () => {
  it("strips the .md wrapper from double-extension code files", () => {
    expect(stripProjectFileWrapper("app/index.html.md")).toBe("app/index.html")
    expect(stripProjectFileWrapper("app/src/main.py.md")).toBe(
      "app/src/main.py"
    )
  })

  it("leaves genuine single-extension markdown files alone", () => {
    expect(stripProjectFileWrapper("app/README.md")).toBe("app/README.md")
    expect(stripProjectFileWrapper("app/index.html")).toBe("app/index.html")
  })
})

describe("unwrapFencedContent", () => {
  it("unwraps a single full-document fenced block", () => {
    const wrapped = "```html\n<h1>Hello</h1>\n```"
    expect(unwrapFencedContent(wrapped)).toBe("<h1>Hello</h1>")
  })

  it("unwraps fences without a language tag", () => {
    expect(unwrapFencedContent("```\nplain\n```")).toBe("plain")
  })

  it("leaves content without a wrapping fence unchanged", () => {
    const text = "# Heading\n\nSome notes with a ```inline``` mention."
    expect(unwrapFencedContent(text)).toBe(text)
  })
})

describe("binary Office content", () => {
  it("classifies native DOCX packages as binary", () => {
    expect(
      isBinaryContentType(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
    ).toBe(true)
  })

  it("preserves DOCX-like bytes through the project ZIP writer", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 255, 128])
    const zip = createZip([{ name: "reports/sample.docx", data: bytes }])
    expect(readZip(zip).get("reports/sample.docx")).toEqual(bytes)
  })

  it("fetches binary DOCX artifacts via authenticated content endpoint, never raw downloadURL", async () => {
    const rawFetch = vi.fn(() =>
      Promise.reject(new Error("Signed storage URL must not be fetched"))
    )
    vi.stubGlobal("fetch", rawFetch)
    const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])
    fetchAgentArtifactContentMock.mockResolvedValueOnce(
      new Response(docxBytes.slice().buffer, { status: 200 })
    )
    const artifact = {
      id: "docx-1",
      path: "reports/sample.docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      downloadURL: "https://files.example/expired.docx",
    } as AgentArtifact
    const resolved = await resolveArtifactBytes(artifact, "main", "shared-kg")
    expect(resolved).toEqual(docxBytes)
    expect(fetchAgentArtifactContentMock).toHaveBeenCalledWith(
      "main",
      "docx-1",
      { kg: "shared-kg", download: true }
    )
    expect(rawFetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it("fails closed instead of decoding a missing binary download as UTF-8", async () => {
    fetchAgentArtifactContentMock.mockRejectedValueOnce(new Error("HTTP 404"))
    const artifact = {
      id: "docx-1",
      path: "reports/sample.docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      downloadURL: "https://files.example/missing.docx",
    } as AgentArtifact
    await expect(resolveArtifactBytes(artifact, "main")).rejects.toThrow(
      /Could not fetch binary artifact/
    )
  })
})
