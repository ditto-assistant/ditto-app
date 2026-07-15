import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { strToU8, zipSync } from "fflate"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DOCX_CONTENT_TYPE } from "@/lib/docx"

const toastError = vi.hoisted(() => vi.fn())
const encodeInWorker = vi.hoisted(() => vi.fn().mockResolvedValue("UEsDBA=="))
vi.mock("sonner-solid", () => ({ toast: { error: toastError } }))
vi.mock("@/lib/docxImport", () => ({
  encodeValidatedDocxFileInWorker: encodeInWorker,
}))

import DocxImportButton from "./DocxImportButton"

const validDocx = zipSync({
  "[Content_Types].xml": strToU8(
    '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  ),
  "word/document.xml": strToU8(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Imported</w:t></w:r></w:p></w:body></w:document>'
  ),
})

const file = () =>
  new File([validDocx.slice()], "Quarterly.docx", {
    type: DOCX_CONTENT_TYPE,
  })

beforeEach(() => {
  toastError.mockReset()
  encodeInWorker.mockClear()
  encodeInWorker.mockResolvedValue("UEsDBA==")
})

describe("DocxImportButton", () => {
  it("validates and hands off binary-safe create fields", async () => {
    const onImport = vi.fn().mockResolvedValue(undefined)
    render(() => (
      <DocxImportButton pathExists={() => false} onImport={onImport} />
    ))
    const button = screen.getByRole("button", { name: "Import Word document" })
    expect(button).toHaveClass("h-11")
    fireEvent.change(screen.getByLabelText("Choose Word document to import"), {
      target: { files: [file()] },
    })
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1))
    expect(onImport.mock.calls[0][0]).toMatchObject({
      path: "docs/Quarterly.docx",
      title: "Quarterly",
      fileType: "docx",
      contentType: DOCX_CONTENT_TYPE,
      originalFilename: "Quarterly.docx",
    })
    expect(onImport.mock.calls[0][0].contentBase64).toMatch(/^UEs/)
  })

  it("blocks duplicate paths before reading or creating", async () => {
    const onImport = vi.fn()
    render(() => (
      <DocxImportButton pathExists={() => true} onImport={onImport} />
    ))
    fireEvent.change(screen.getByLabelText("Choose Word document to import"), {
      target: { files: [file()] },
    })
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "A document already exists at that path"
      )
    )
    expect(onImport).not.toHaveBeenCalled()
  })

  it("rejects a manually supplied non-docx file before worker validation", async () => {
    const onImport = vi.fn()
    render(() => (
      <DocxImportButton pathExists={() => false} onImport={onImport} />
    ))
    fireEvent.change(screen.getByLabelText("Choose Word document to import"), {
      target: { files: [new File(["text"], "notes.txt")] },
    })
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Choose a Word document ending in .docx"
      )
    )
    expect(encodeInWorker).not.toHaveBeenCalled()
    expect(onImport).not.toHaveBeenCalled()
  })

  it("shows only the detailed importer error when create fails", async () => {
    const onImport = vi.fn().mockRejectedValue(new Error("path conflict"))
    render(() => (
      <DocxImportButton pathExists={() => false} onImport={onImport} />
    ))
    fireEvent.change(screen.getByLabelText("Choose Word document to import"), {
      target: { files: [file()] },
    })
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError).toHaveBeenCalledWith(
      "Could not import Word document: path conflict"
    )
  })

  it("disables both accessible controls without write permission", () => {
    render(() => (
      <DocxImportButton disabled pathExists={() => false} onImport={vi.fn()} />
    ))
    expect(
      screen.getByRole("button", { name: "Import Word document" })
    ).toBeDisabled()
    expect(
      screen.getByLabelText("Choose Word document to import")
    ).toBeDisabled()
  })
})
