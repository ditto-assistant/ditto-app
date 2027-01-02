import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { readWorkbookFile } from "./workbookFile"
import { newWorkbook, readWorkbook, writeWorkbook } from "./workbookEngine"

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  content: vi.fn(),
  shared: vi.fn(),
  presign: vi.fn(),
}))
vi.mock("@/api/agentArtifacts", () => ({
  readAgentArtifact: mocks.read,
  fetchAgentArtifactContent: mocks.content,
  fetchAgentArtifactWorkbook: mocks.shared,
}))
vi.mock("@/api/bucket", () => ({ presignURLV2: mocks.presign }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: "me" } }),
}))

const row = { id: "wb", agentId: "main" }
const detail = (over: Record<string, unknown> = {}, content = "") => ({
  artifact: {
    title: "Budget.xlsx",
    metadata: { workbookFormat: "xlsx", ...over },
  },
  content,
  truncated: false,
})
const xlsx = async (text: string) => {
  const book = newWorkbook()
  book.worksheets[0].getCell("A1").value = text
  return writeWorkbook(book)
}
const firstCell = async (blob: Blob) =>
  (await readWorkbook(await blob.arrayBuffer())).worksheets[0].getCell("A1")
    .value

describe("readWorkbookFile", () => {
  const fetchFile = vi.fn()
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("fetch", fetchFile)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("saves the last file saved to the Library, through a fresh link", async () => {
    mocks.read.mockResolvedValue(
      detail(
        { workbookFileURL: "https://files.test/me/workbooks/old.xlsx" },
        "# Budget.xlsx\n\n[workbook-source]: https://files.test/me/workbooks/new.xlsx\n"
      )
    )
    mocks.presign.mockResolvedValue({ presignedURL: "https://files.test/ok" })
    fetchFile.mockResolvedValue(new Response(await xlsx("Rent")))

    const file = await readWorkbookFile(row, "graph")

    expect(mocks.read).toHaveBeenCalledWith("main", "wb", { kg: "graph" })
    expect(mocks.presign.mock.calls[0][0]).toBe("workbooks/new.xlsx")
    expect(fetchFile).toHaveBeenCalledExactlyOnceWith("https://files.test/ok")
    expect(file?.filename).toBe("Budget.xlsx")
    expect(await firstCell(file!.blob)).toBe("Rent")
  })

  it("saves an empty workbook for a new spreadsheet", async () => {
    mocks.read.mockResolvedValue(detail())
    const file = await readWorkbookFile(row, "")
    expect(await firstCell(file!.blob)).toBeNull()
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it("reads a spreadsheet someone else saved through its Library file", async () => {
    mocks.read.mockResolvedValue(
      detail({ workbookFileURL: "https://files.test/other/book.xlsx" })
    )
    mocks.shared.mockResolvedValue(new Response(await xlsx("Rent")))
    const file = await readWorkbookFile(row, "graph")
    expect(mocks.shared).toHaveBeenCalledExactlyOnceWith("main", "wb", {
      kg: "graph",
    })
    expect(await firstCell(file!.blob)).toBe("Rent")
    expect(fetchFile).not.toHaveBeenCalled()
    expect(mocks.presign).not.toHaveBeenCalled()
  })

  it("does not try the plain link after a server failure", async () => {
    mocks.read.mockResolvedValue(
      detail({ workbookFileURL: "https://files.test/other/book.xlsx" })
    )
    mocks.shared.mockRejectedValue(new DittoHTTPError(500, "HTTP 500"))
    await expect(readWorkbookFile(row, "")).rejects.toThrow("HTTP 500")
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it("rejects when the file can't be fetched", async () => {
    mocks.read.mockResolvedValue(
      detail({ workbookFileURL: "https://files.test/other/book.xlsx" })
    )
    mocks.shared.mockRejectedValue(new DittoHTTPError(404, "HTTP 404"))
    fetchFile.mockResolvedValue(new Response("", { status: 403 }))
    await expect(readWorkbookFile(row, "")).rejects.toThrow(
      "Could not download the workbook"
    )
    expect(mocks.presign).not.toHaveBeenCalled()
  })

  it("saves a copy, whose record has no metadata", async () => {
    mocks.read.mockResolvedValue({
      artifact: {
        title: "Budget copy.xlsx",
        fileType: "md",
        path: "workbooks/1 copy.md",
      },
      content:
        '# Budget.xlsx\n\nExcel workbook. Download: https://files.test/me/workbooks/up.xlsx\n\n```json\n{"sheets":[]}\n```',
      truncated: false,
    })
    mocks.presign.mockResolvedValue({ presignedURL: "https://files.test/ok" })
    fetchFile.mockResolvedValue(new Response(await xlsx("Rent")))

    const file = await readWorkbookFile(row, "")

    expect(mocks.presign.mock.calls[0][0]).toBe("workbooks/up.xlsx")
    expect(file?.filename).toBe("Budget copy.xlsx")
    expect(await firstCell(file!.blob)).toBe("Rent")
  })

  it("leaves an ordinary document alone", async () => {
    mocks.read.mockResolvedValue({
      ...detail(),
      artifact: { title: "notes.xlsx", metadata: {} },
    })
    await expect(readWorkbookFile(row, "")).resolves.toBeNull()
  })
})
