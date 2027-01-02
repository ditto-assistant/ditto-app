import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render as renderDOM,
  screen,
  waitFor as waitForDOM,
} from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { IDBFactory, IDBObjectStore } from "fake-indexeddb"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DocumentAssistantValidationError } from "@/lib/documentAssistant"
import { DittoHTTPError } from "@/types/errors"
import WorkbookEditor from "./WorkbookEditor"
import { newWorkbook } from "./workbookEngine"
import { WorkbookError } from "./workbookError"
import * as workbookEngine from "./workbookEngine"
import { within } from "@solidjs/testing-library"

const mocks = vi.hoisted(() => ({
  uid: "qa-user",
  upload: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  request: vi.fn(),
  confirm: vi.fn(),
  shared: vi.fn<(...args: unknown[]) => Promise<Response>>(),
  graph: vi.fn<() => { ready: boolean; canWrite: boolean; kgID: string }>(),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: mocks.confirm }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => mocks.graph,
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useCreateAgentArtifact: () => ({
    isPending: false,
    mutate: mocks.create,
  }),
  useUpdateAgentArtifactContent: () => ({
    isPending: false,
    mutate: mocks.update,
  }),
}))
vi.mock("@/api/userContent", () => ({ uploadFile: mocks.upload }))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactWorkbook: mocks.shared,
}))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: mocks.request,
}))
// These functional assertions include real XLSX compression and IndexedDB
// transactions; the full suite can exceed the DOM helper's default one second.
const waitFor: typeof waitForDOM = (callback, options) =>
  waitForDOM(callback, { timeout: 5000, ...options })
let client: QueryClient
const render = (ui: () => import("@solidjs/web").JSX.Element) => {
  client = new QueryClient()
  return renderDOM(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
}
let accountSequence = 0
const previewBar = () =>
  within(document.querySelector<HTMLElement>(".preview-bar")!)
const panel = () =>
  within(document.querySelector<HTMLElement>(".document-assistant-sheet")!)
const toolbar = () =>
  within(document.querySelector<HTMLElement>(".workbook-toolbar")!)
const formulaBar = () =>
  within(document.querySelector<HTMLElement>(".workbook-formula")!)
const firstRow = () => {
  const row = document.querySelector<HTMLElement>(".workbook-grid tbody tr")
  if (!row) throw new Error("Workbook grid row not mounted yet")
  return within(row)
}
const sheetTabs = () =>
  within(document.querySelector<HTMLElement>(".workbook-tabs")!)
function mount(canSave: boolean | (() => boolean) = true) {
  render(() => (
    <WorkbookEditor
      onBack={() => {}}
      artifactId="qa-workbook"
      artifactRevision={3}
      canSave={typeof canSave === "function" ? canSave() : canSave}
    />
  ))
  return previewBar().getByRole("button", { name: "Save workbook to Library" })
}
async function seedDraft(
  baseRevision?: number,
  dirty?: boolean,
  overrides: {
    isCopy?: boolean
    copyArtifactId?: string
    sourceIdentity?: string
  } = {},
  artifactKey = "qa-workbook"
) {
  const book = newWorkbook()
  book.worksheets[0].getCell("A1").value = 42
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ditto-local-workbooks", 1)
    request.onupgradeneeded = () =>
      request.result.createObjectStore("workbooks")
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("workbooks", "readwrite")
    tx.objectStore("workbooks").put(
      { name: "QA.xlsx", model: book.model, baseRevision, dirty, ...overrides },
      `${mocks.uid}::${artifactKey}`
    )
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}
describe("Workbook editor persistence and permissions", () => {
  it("keeps the Library acknowledgement when a pending local write finishes", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const key = `${mocks.uid}::qa-workbook`
    const written = Promise.withResolvers<void>()
    let releaseLocalWrite: (() => void) | undefined
    let writes = 0
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(
      function (this: IDBObjectStore, value, recordKey) {
        const request = put.call(this, value, recordKey)
        if (recordKey !== key) return request
        const transaction = this.transaction
        if (++writes === 1) {
          // Hold the actual local write's acknowledgement until the Library
          // save succeeds, without guessing how long IndexedDB or XLSX takes.
          Object.defineProperty(transaction, "oncomplete", {
            set(handler) {
              transaction.addEventListener("complete", (event) => {
                releaseLocalWrite = () => handler.call(transaction, event)
              })
            },
          })
        } else if (writes === 2) {
          // The quiet post-save write is queued after the held edit write.
          transaction.addEventListener("complete", () => written.resolve())
        }
        return request
      }
    )
    const formula = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(formula, { target: { value: "Pending save" } })
    await fireEvent.keyDown(formula, { key: "s", metaKey: true })
    await waitFor(() =>
      expect(screen.getByText("Saved to Library")).toBeVisible()
    )
    await waitFor(() => expect(releaseLocalWrite).toBeTypeOf("function"))
    releaseLocalWrite!()
    await written.promise
    flush()
    expect(screen.getByText("Saved to Library")).toBeVisible()

    await fireEvent.input(formula, { target: { value: "Newer local edit" } })
    await fireEvent.keyDown(formula, { key: "Enter" })
    await waitFor(() => expect(screen.getByText("Saved locally")).toBeVisible())
  })

  it.each([
    ["toolbar", "ctrl"],
    ["toolbar", "meta"],
    ["formula", "ctrl"],
    ["formula", "meta"],
    ["grid", "ctrl"],
    ["grid", "meta"],
  ] as const)("saves from the %s with %s+S", async (location, modifier) => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const formula = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(formula, {
      target: { value: "Keyboard save fixture" },
    })
    flush()
    const target =
      location === "formula"
        ? formula
        : location === "grid"
          ? screen.getByRole("button", { name: "A1: 42" })
          : screen.getByRole("button", { name: "Download Excel workbook" })
    target.focus()
    expect(
      await fireEvent.keyDown(target, {
        key: "s",
        ctrlKey: modifier === "ctrl",
        metaKey: modifier === "meta",
      })
    ).toBe(false)
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce())
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: "qa-workbook",
        baseRevision: 3,
        content: expect.stringContaining("Keyboard save fixture"),
      })
    )
  })

  it.each(["read-only", "repeat"])(
    "does not save a %s shortcut",
    async (mode) => {
      await seedDraft(3, true)
      mount(mode !== "read-only")
      const cell = await screen.findByRole("button", { name: "A1: 42" })
      expect(
        await fireEvent.keyDown(cell, {
          key: "s",
          ctrlKey: true,
          repeat: mode === "repeat",
        })
      ).toBe(false)
      expect(mocks.upload).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    { altKey: true },
    { shiftKey: true },
    { isComposing: true },
    { metaKey: true },
  ])("keeps other Save chords unhandled: %j", async (modifiers) => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    expect(
      await fireEvent.keyDown(save, {
        key: "s",
        ctrlKey: true,
        ...modifiers,
      })
    ).toBe(true)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    vi.resetAllMocks()
    // A save/cleanup transaction from the previous fixture must not adopt the
    // next fixture's fake database or count as its Library request.
    mocks.uid = `qa-user-${++accountSequence}`
    vi.stubGlobal("indexedDB", new IDBFactory())
    mocks.graph.mockReturnValue({ ready: true, canWrite: true, kgID: "" })
    mocks.upload.mockResolvedValue({
      fileURL: "https://example.com/qa.xlsx",
      fileID: "qa-file",
    })
    mocks.create.mockResolvedValue({ id: "qa-copy", revision: 1 })
    mocks.update.mockResolvedValue({ revision: 4 })
    // No shared upload, so the plain link is used.
    mocks.shared.mockRejectedValue(new DittoHTTPError(404, "HTTP 404"))
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  async function propose(sheet = "Sheet1") {
    mocks.request.mockResolvedValueOnce(
      JSON.stringify({
        type: "proposal",
        title: "QA change",
        message: "Set A1",
        edits: [{ sheet, address: "A1", value: 99 }],
      })
    )
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Send editing request" })
    )
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Apply changes" })
      ).toBeVisible()
    )
  }
  async function attachmentSource(value: number) {
    const workbook = newWorkbook()
    workbook.worksheets[0].getCell("A1").value = value
    return new Uint8Array(await workbook.xlsx.writeBuffer())
  }
  it("recovers an untagged new-workbook draft without reusing its old canonical copy target", async () => {
    await seedDraft(
      1,
      true,
      { isCopy: true, copyArtifactId: "old-copy" },
      "new"
    )
    const open = () => render(() => <WorkbookEditor onBack={() => {}} />)
    open()
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
    )
    expect(screen.getByText(/Recovered an older local workbook/)).toBeVisible()
    cleanup()
    // The migration preserves unsaved content across another remount.
    open()
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
    )
    await saveAttachment()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.update).not.toHaveBeenCalled()
  }, 15000)
  const openAttachment = (sourceId: string, url: string) =>
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        sourceId={sourceId}
        initialURL={url}
        initialFilename="Same.xlsx"
      />
    ))
  async function saveAttachment() {
    const save = previewBar().getByRole("button", {
      name: "Save workbook copy to Library",
    })
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    flush()
    await waitFor(() =>
      expect(screen.getByText(/Copy saved to Library/)).toBeVisible()
    )
  }
  it("opens Find from the spreadsheet toolbar and formula bar and restores focus", async () => {
    await seedDraft()
    mount()
    await screen.findByRole("button", { name: "A1: 42" })

    const view = within(
      screen.getByRole("toolbar", { name: "Spreadsheet tools" })
    ).getByRole("button", { name: "View" })
    const formula = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    for (const [trigger, modifier] of [
      [view, { metaKey: true }],
      [formula, { ctrlKey: true }],
    ] as const) {
      trigger.focus()
      const dispatched = await fireEvent.keyDown(trigger, {
        key: "f",
        ...modifier,
      })
      expect(dispatched).toBe(false)
      const find = screen.getByRole("textbox", { name: "Find in sheet" })
      await waitFor(() => expect(find).toHaveFocus())
      await fireEvent.keyDown(find, { key: "Escape" })
      expect(
        screen.queryByRole("textbox", { name: "Find in sheet" })
      ).toBeNull()
      expect(trigger).toHaveFocus()
    }

    expect(
      await fireEvent.keyDown(view, { key: "F", metaKey: true, shiftKey: true })
    ).toBe(true)
    expect(screen.queryByRole("textbox", { name: "Find in sheet" })).toBeNull()
    await fireEvent.click(view)
    const findButton = screen.getByRole("button", { name: "Find" })
    await fireEvent.click(findButton)
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Find in sheet" })
      ).toHaveFocus()
    )
    await fireEvent.click(screen.getByRole("button", { name: "Close find" }))
    expect(findButton).toHaveFocus()
  })

  it("cancels only the cell edit on Escape and returns to the cell", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const onWindowEscape = vi.fn((event: KeyboardEvent) => {
      if (event.key === "Escape") return event.defaultPrevented
    })
    window.addEventListener("keydown", onWindowEscape)
    try {
      const cell = firstRow().getByRole("button", { name: "A1: 42" })
      const formula = formulaBar().getByRole("textbox", {
        name: "Selected cell value or formula",
      })
      cell.focus()
      await fireEvent.keyDown(cell, { key: "q" })
      expect(document.activeElement).toBe(formula)
      await fireEvent.input(formula, { target: { value: "qa" } })
      flush()

      // The file viewer closes on an Escape nobody claimed.
      await fireEvent.keyDown(formula, { key: "Escape" })
      expect(onWindowEscape).toHaveLastReturnedWith(true)
      expect(document.activeElement).toBe(cell)
      expect(cell).toHaveAccessibleName("A1: 42")
      expect(formula).toHaveValue("42")

      await fireEvent.keyDown(cell, { key: "Escape" })
      expect(onWindowEscape).toHaveLastReturnedWith(false)

      // Entering the formula bar without typing is still one step back.
      await fireEvent.keyDown(cell, { key: "F2" })
      expect(document.activeElement).toBe(formula)
      await fireEvent.keyDown(formula, { key: "Escape" })
      expect(onWindowEscape).toHaveLastReturnedWith(true)
      expect(document.activeElement).toBe(cell)
    } finally {
      window.removeEventListener("keydown", onWindowEscape)
    }
  })

  it("saves on Tab and moves to the next cell, and back on Shift+Tab", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const formula = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    const focusedCell = () => document.activeElement?.getAttribute("aria-label")

    formula.focus()
    // Nothing typed: Shift+Tab leaves the field, so the keyboard isn't trapped.
    expect(
      await fireEvent.keyDown(formula, { key: "Tab", shiftKey: true })
    ).toBe(true)

    await fireEvent.input(formula, { target: { value: "xy" } })
    flush()
    expect(await fireEvent.keyDown(formula, { key: "Tab" })).toBe(false)
    await waitFor(() => expect(focusedCell()).toMatch(/^B1/))
    expect(screen.getByRole("button", { name: "A1: xy" })).toBeVisible()

    await fireEvent.keyDown(document.activeElement!, { key: "z" })
    flush()
    expect(document.activeElement).toBe(formula)
    await fireEvent.input(formula, { target: { value: "zw" } })
    flush()
    expect(
      await fireEvent.keyDown(formula, { key: "Tab", shiftKey: true })
    ).toBe(false)
    await waitFor(() => expect(focusedCell()).toBe("A1: xy"))
    expect(screen.getByRole("button", { name: "B1: zw" })).toBeVisible()
  })

  it("selects the next cell's value on Enter, so typing replaces it", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const formula = formulaBar().getByRole<HTMLInputElement>("textbox", {
      name: "Selected cell value or formula",
    })
    const enter = (value: string) => {
      fireEvent.input(formula, { target: { value } })
      flush()
      fireEvent.keyDown(formula, { key: "Enter" })
      flush()
    }
    await fireEvent.click(screen.getByRole("button", { name: /^A2:/ }))
    formula.focus()
    enter("$1,200")
    await fireEvent.click(screen.getByRole("button", { name: /^A1:/ }))
    formula.focus()
    enter("7")

    expect(document.activeElement).toBe(formula)
    expect(formula.value).not.toBe("")
    // What a key press would replace is the whole value.
    expect([formula.selectionStart, formula.selectionEnd]).toEqual([
      0,
      formula.value.length,
    ])
    formula.setRangeText("900")
    enter(formula.value)
    expect(screen.getByRole("button", { name: "A1: 7" })).toBeVisible()
    expect(screen.getByRole("button", { name: "A2: $900" })).toBeVisible()
  })

  describe("the value bar follows the selected cell", () => {
    const formula = () =>
      document.querySelector<HTMLInputElement>(
        '[aria-label="Selected cell value or formula"]'
      )!
    // By selector: a role query over every cell of the grid takes too long.
    const cell = (address: string) =>
      document.querySelector<HTMLElement>(
        `.workbook-grid button[aria-label^="${address}:"]`
      )!
    const click = async (element: HTMLElement, shiftKey = false) => {
      await fireEvent.click(element, { shiftKey })
      flush()
    }
    const type = async (value: string) => {
      await fireEvent.input(formula(), { target: { value } })
      flush()
      await fireEvent.keyDown(formula(), { key: "Enter" })
      flush()
    }
    const press = (name: string) =>
      click(toolbar().getByRole("button", { name }))
    const open = async () => {
      await seedDraft(3, true)
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      await click(cell("A3"))
      await type("pink")
      await type("grey")
      await press("Data")
      await click(cell("A3"))
      expect(formula().value).toBe("pink")
    }

    it("after a sort, so an edit adds to what the cell holds now", async () => {
      await open()
      await click(cell("A4"), true)
      await press("Sort A–Z")
      expect(formula().value).toBe("grey")
      await type(`${formula().value}?`)
      expect(cell("A3")).toHaveAccessibleName("A3: grey?")
      expect(cell("A4")).toHaveAccessibleName("A4: pink")
    })

    it("after rows and columns are inserted or deleted, and after a fill", async () => {
      await open()
      const change = async (value: string) => {
        await fireEvent.change(
          toolbar().getByRole("combobox", {
            name: "Insert or delete rows and columns",
          }),
          { target: { value } }
        )
        flush()
      }
      await change("delete-row")
      expect(formula().value).toBe("grey")
      await change("insert-row")
      expect(formula().value).toBe("")
      await click(cell("A4"))
      expect(formula().value).toBe("grey")
      await change("insert-column")
      expect(formula().value).toBe("")
      await change("delete-column")
      expect(formula().value).toBe("grey")
      // Selected upwards, so that the fill changes the selected cell.
      await click(cell("A1"), true)
      await press("Fill down")
      expect(formula().value).toBe("42")
    })
  })

  it("keeps text being typed when the sheet changes around it", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const formula = formulaBar().getByRole<HTMLInputElement>("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(formula, { target: { value: "half typed" } })
    flush()
    await fireEvent.keyDown(
      screen.getByRole("button", { name: "Resize column B" }),
      { key: "ArrowRight" }
    )
    flush()
    expect(formula.value).toBe("half typed")
    await fireEvent.keyDown(formula, { key: "Enter" })
    flush()
    expect(screen.getByRole("button", { name: "A1: half typed" })).toBeVisible()
  })

  it("extends the selection one step per Shift+arrow, also past the visible rows", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const range = () =>
      formulaBar()
        .getByRole("textbox", { name: "Go to cell or range" })
        .getAttribute("placeholder")
    const press = async (key: string, shiftKey = true) => {
      await fireEvent.keyDown(document.activeElement!, { key, shiftKey })
      flush()
      await Promise.resolve()
    }
    const a1 = screen.getByRole("button", { name: "A1: 42" })
    await fireEvent.click(a1)
    a1.focus()
    for (let i = 0; i < 3; i++) await press("ArrowDown")
    expect(range()).toBe("A1:A4")
    expect(document.activeElement).toBe(a1)
    await press("ArrowRight")
    expect(range()).toBe("A1:B4")
    await press("ArrowUp")
    expect(range()).toBe("A1:B3")
    // Without Shift it moves on from the first cell.
    await press("ArrowDown", false)
    expect(range()).toBe("A2")

    const a100 = screen.getByRole("button", { name: "A100: empty" })
    await fireEvent.click(a100)
    a100.focus()
    await press("ArrowDown")
    await press("ArrowDown")
    expect(range()).toBe("A100:A102")
    await press("ArrowUp")
    await press("ArrowUp")
    expect(range()).toBe("A100")
    expect(document.activeElement).toHaveAccessibleName("A100: empty")
  })

  it("says where a reopened spreadsheet is saved", async () => {
    const status = () => document.querySelector(".preview-status")?.textContent
    let save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    expect(status()).toBe("Saved to Library")
    cleanup()

    await seedDraft(3, false)
    save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    expect(status()).toBe("Saved to Library")
    cleanup()

    await seedDraft(3, true)
    save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    expect(status()).toBe("Saved locally")
  })

  it("drops an edit's error once a later edit works", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const formula = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.click(screen.getByRole("button", { name: /^A2:/ }))
    await fireEvent.input(formula, { target: { value: "Tea" } })
    flush()
    await fireEvent.keyDown(formula, { key: "Enter" })
    flush()
    await fireEvent.click(screen.getByRole("button", { name: /^A1:/ }))
    flush()
    await fireEvent.click(toolbar().getByRole("button", { name: "Data" }))
    flush()
    const summarize = () =>
      fireEvent.click(
        toolbar().getByRole("button", { name: "Summarize selection" })
      )
    await summarize()
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(/Select a header row/)

    await fireEvent.click(screen.getByRole("button", { name: /^B2:/ }), {
      shiftKey: true,
    })
    flush()
    await summarize()
    flush()
    expect(sheetTabs().getByRole("button", { name: /^Summary/ })).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("clears a half-typed cell address on Escape before the file can close", async () => {
    await seedDraft(3, true)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const nameBox = formulaBar().getByRole("textbox", {
      name: "Go to cell or range",
    })
    await fireEvent.input(nameBox, { target: { value: "B2" } })
    flush()
    expect(await fireEvent.keyDown(nameBox, { key: "Escape" })).toBe(false)
    expect(nameBox).toHaveValue("")
    expect(await fireEvent.keyDown(nameBox, { key: "Escape" })).toBe(true)
  })

  it("returns focus to the matching cell when Find moved beyond the visible rows", async () => {
    const workbook = newWorkbook()
    const sheet = workbook.worksheets[0]
    sheet.getCell("A1").value = "Initial"
    sheet.getCell("C145").value = "Orchid"
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(bytes))
    )
    openAttachment("search", "https://example.com/search.xlsx")

    const cell = await screen.findByRole("button", { name: "A1: Initial" })
    cell.focus()
    await fireEvent.keyDown(cell, { key: "f", metaKey: true })
    const find = screen.getByRole("textbox", { name: "Find in sheet" })
    await fireEvent.input(find, { target: { value: "Orchid" } })
    await fireEvent.click(screen.getByRole("button", { name: "Find next" }))
    const match = screen.getByRole("button", { name: "C145: Orchid" })
    expect(cell).not.toBeInTheDocument()
    await fireEvent.keyDown(find, { key: "Escape" })
    expect(match).toHaveFocus()
  })

  it("keeps attachment copies separate with equal filenames and no artifact URL parameter", async () => {
    expect(new URLSearchParams(window.location.search).has("artifact")).toBe(
      false
    )
    const a = await attachmentSource(12)
    const b = await attachmentSource(34)
    const fetchSource = vi.fn((url: string) =>
      Promise.resolve(new Response(url.endsWith("a.xlsx") ? a : b))
    )
    vi.stubGlobal("fetch", fetchSource)
    mocks.create
      .mockResolvedValueOnce({ id: "copy-a", revision: 1 })
      .mockResolvedValueOnce({ id: "copy-b", revision: 1 })
    openAttachment("attachment-a", "https://example.com/a.xlsx")
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 12" })).toBeVisible()
    )
    await saveAttachment()
    cleanup()

    openAttachment("attachment-b", "https://example.com/b.xlsx")
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 34" })).toBeVisible()
    )
    await saveAttachment()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.update).not.toHaveBeenCalled()
    expect(fetchSource).toHaveBeenCalledWith("https://example.com/b.xlsx")
    cleanup()

    fetchSource.mockClear()
    // The originating attachment still reopens its own canonical copy.
    openAttachment("attachment-a", "https://example.com/a.xlsx?refreshed=1")
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 12" })).toBeVisible()
    )
    expect(fetchSource).not.toHaveBeenCalled()
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "19" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await waitFor(() => expect(screen.getByText("Saved locally")).toBeVisible())
    await fireEvent.click(
      previewBar().getByRole("button", {
        name: "Save workbook copy to Library",
      })
    )
    flush()
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({
          artifactId: "copy-a",
          baseRevision: 1,
        })
      )
    )
  }, 15000)
  it.each(["user", "graph"])(
    "does not adopt a saved attachment copy after a %s switch",
    async (changedScope) => {
      const bytes = await attachmentSource(12)
      const fetchSource = vi.fn(() => Promise.resolve(new Response(bytes)))
      vi.stubGlobal("fetch", fetchSource)
      openAttachment("attachment-a", "https://example.com/a.xlsx")
      await saveAttachment()
      cleanup()
      if (changedScope === "user") mocks.uid += "-other"
      else
        mocks.graph.mockReturnValue({
          ready: true,
          canWrite: true,
          kgID: "other-graph",
        })
      fetchSource.mockClear()
      openAttachment("attachment-a", "https://example.com/a.xlsx")
      await saveAttachment()
      expect(fetchSource).toHaveBeenCalledTimes(1)
      expect(mocks.create).toHaveBeenCalledTimes(2)
      expect(mocks.update).not.toHaveBeenCalled()
    },
    15000
  )
  it("rejects a stored copy whose recorded source does not match its recovery slot", async () => {
    const bytes = await attachmentSource(12)
    const fetchSource = vi.fn(() => Promise.resolve(new Response(bytes)))
    vi.stubGlobal("fetch", fetchSource)
    openAttachment("attachment-a", "https://example.com/a.xlsx")
    await saveAttachment()
    cleanup()
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("ditto-local-workbooks", 1)
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("workbooks", "readwrite")
      const store = tx.objectStore("workbooks")
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        cursor.update({
          ...cursor.value,
          sourceIdentity: "another-source",
          copyArtifactId: "foreign-copy",
        })
        cursor.continue()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
    fetchSource.mockClear()
    openAttachment("attachment-a", "https://example.com/a.xlsx")
    await saveAttachment()
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.update).not.toHaveBeenCalled()
  }, 15000)
  it("accepts case-only dropdown matches through the cell editor and rejects other values", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(toolbar().getByRole("button", { name: "Data" }))
    flush()
    await fireEvent.input(
      toolbar().getByRole("textbox", { name: "Dropdown values" }),
      {
        target: { value: "Apple, Pear" },
      }
    )
    flush()
    await fireEvent.click(
      toolbar().getByRole("button", { name: "Apply dropdown" })
    )
    flush()
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "apple" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(firstRow().getByRole("button", { name: "A1: apple" })).toBeVisible()
    expect(
      screen.queryByText("Choose a value from the dropdown.")
    ).not.toBeInTheDocument()
    await fireEvent.click(firstRow().getByRole("button", { name: "A1: apple" }))
    flush()
    await fireEvent.input(input, { target: { value: "Banana" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(screen.getByText("Choose a value from the dropdown.")).toBeVisible()
    expect(firstRow().getByRole("button", { name: "A1: apple" })).toBeVisible()
    expect(
      firstRow().queryByRole("button", { name: "A1: Banana" })
    ).not.toBeInTheDocument()
  })
  it("keeps a failed proposal available and only marks successful edits applied", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await propose()
    const action = vi
      .spyOn(workbookEngine, "applyEdits")
      .mockImplementationOnce(() => {
        throw new Error("QA rejected edit")
      })
    await fireEvent.click(screen.getByRole("button", { name: "Apply changes" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("QA rejected edit")).toBeVisible()
    )
    expect(screen.getByRole("button", { name: "Discard" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Apply changes" })).toBeEnabled()
    action.mockRestore()
    await fireEvent.click(screen.getByRole("button", { name: "Apply changes" }))
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull()
    )
    expect(
      firstRow().getByRole("button", { name: "A1: 99", hidden: true })
    ).toBeInTheDocument()
  }, 15000)
  it("does not render a stale proposal after undo removes its sheet", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      sheetTabs().getByRole("button", { name: "Add sheet" })
    )
    flush()
    await propose("Sheet2")
    await fireEvent.click(
      toolbar().getByRole("button", {
        name: "Undo workbook changes",
        hidden: true,
      })
    )
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull()
    )
    expect(
      screen.getAllByText(/workbook changed after this proposal/i).length
    ).toBeGreaterThan(0)
    expect(
      screen.getByRole("table", { name: "Sheet1 sheet", hidden: true })
    ).toBeInTheDocument()
  }, 15000)
  it("uses unique sheet names from the sidebar after renaming a sheet", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Workbook sheets" })
    )
    flush()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "New sheet name" }),
      { target: { value: "Sheet2" } }
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename current sheet" })
    )
    flush()
    const sidebar = document.querySelector(".workbook-sidebar") as HTMLElement
    await fireEvent.click(
      within(sidebar).getByRole("button", { name: "Add sheet" })
    )
    flush()
    expect(screen.getByRole("table", { name: "Sheet3 sheet" })).toBeVisible()
  })
  describe("renaming a sheet", () => {
    const field = () => screen.getByRole("textbox", { name: "New sheet name" })
    const sidebar = () =>
      within(document.querySelector<HTMLElement>(".workbook-sidebar")!)
    const rename = async (name: string, withEnter = false) => {
      await fireEvent.input(field(), { target: { value: name } })
      flush()
      if (withEnter) await fireEvent.keyDown(field(), { key: "Enter" })
      else
        await fireEvent.click(
          sidebar().getByRole("button", { name: "Rename current sheet" })
        )
      flush()
    }
    const open = async () => {
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      await fireEvent.click(
        previewBar().getByRole("button", { name: "Workbook sheets" })
      )
      flush()
      await fireEvent.click(
        sheetTabs().getByRole("button", { name: "Add sheet" })
      )
      flush()
    }
    const pressed = (name: string) =>
      expect(sheetTabs().getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        "true"
      )

    it("shows the new name at once in the tabs and the panel, also on Enter", async () => {
      await open()
      await rename("Plans", true)
      pressed("Plans")
      expect(sidebar().getByRole("button", { name: "Plans" })).toBeVisible()
      expect(sheetTabs().queryByRole("button", { name: "Sheet2" })).toBeNull()
      expect(field()).toHaveValue("")
      await rename("plans")
      pressed("plans")
      await fireEvent.click(
        toolbar().getByRole("button", { name: "Undo workbook changes" })
      )
      flush()
      // Still the second sheet, not a jump to the first.
      pressed("Plans")
    })

    it("keeps the next change after a refused one", async () => {
      await open()
      await rename("sheet1")
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Another sheet is already named “Sheet1”. Choose another name."
      )
      pressed("Sheet2")
      expect(field()).toHaveValue("sheet1")
      const bold = toolbar().getByRole("button", { name: "Bold selected cell" })
      await fireEvent.click(bold)
      flush()
      expect(bold).toHaveAttribute("aria-pressed", "true")
      await rename("sheet1")
      await rename("Plans")
      pressed("Plans")
      expect(screen.queryByRole("alert")).toBeNull()
    })
  })

  it("preserves dirty drafts when replacement is cancelled and replaces only on confirmation", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "73" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await fireEvent.click(toolbar().getByRole("button", { name: "View" }))
    flush()
    const confirm = mocks.confirm
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    await fireEvent.click(
      toolbar().getByRole("button", { name: "New workbook" })
    )
    flush()
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmLabel: "Discard changes",
        cancelLabel: "Keep editing",
        variant: "destructive",
      })
    )
    expect(firstRow().getByRole("button", { name: "A1: 73" })).toBeVisible()
    await fireEvent.click(
      toolbar().getByRole("button", { name: "New workbook" })
    )
    flush()
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(firstRow().queryByRole("button", { name: "A1: 73" })).toBeNull()
    )
    expect(input).toHaveValue("")
  })
  it("does not replace a draft after the account changes while confirmation is open", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "73" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await fireEvent.click(toolbar().getByRole("button", { name: "View" }))
    flush()
    let accept!: (approved: boolean) => void
    mocks.confirm.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        accept = resolve
      })
    )
    await fireEvent.click(
      toolbar().getByRole("button", { name: "New workbook" })
    )
    flush()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    const priorInput = (input as HTMLInputElement).value
    mocks.uid = "different-account"
    accept(true)
    await Promise.resolve()
    expect(firstRow().getByRole("button", { name: "A1: 73" })).toBeVisible()
    expect(input).toHaveValue(priorInput)
  })
  it.each(["graph", "artifact"] as const)(
    "preserves edits when %s permission is revoked during replacement confirmation",
    async (kind) => {
      const [canSave, setCanSave] = createSignal(true)
      const save = mount(canSave)
      await waitFor(() => expect(save).toBeEnabled())
      const input = formulaBar().getByRole("textbox", {
        name: "Selected cell value or formula",
      })
      await fireEvent.input(input, { target: { value: "73" } })
      flush()
      await fireEvent.keyDown(input, { key: "Enter" })
      flush()
      await fireEvent.click(toolbar().getByRole("button", { name: "View" }))
      flush()
      let accept!: (approved: boolean) => void
      mocks.confirm.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          accept = resolve
        })
      )
      await fireEvent.click(
        toolbar().getByRole("button", { name: "New workbook" })
      )
      flush()
      await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
      if (kind === "graph")
        mocks.graph.mockReturnValue({ ready: true, canWrite: false, kgID: "" })
      else setCanSave(false)
      flush()
      accept(true)
      await Promise.resolve()
      expect(firstRow().getByRole("button", { name: "A1: 73" })).toBeVisible()
      expect(mocks.create).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    }
  )
  it("keeps the draft and shows an error when replacement confirmation rejects", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "73" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await fireEvent.click(toolbar().getByRole("button", { name: "View" }))
    flush()
    mocks.confirm.mockRejectedValueOnce(new Error("confirmation unavailable"))
    await fireEvent.click(
      toolbar().getByRole("button", { name: "New workbook" })
    )
    flush()
    expect(
      await screen.findByText("Could not replace this workbook. Try again.")
    ).toBeVisible()
    expect(firstRow().getByRole("button", { name: "A1: 73" })).toBeVisible()
  })
  it("can start a local copy from a file that was already read-only", async () => {
    await seedDraft(3, true)
    mount(false)
    await waitFor(() =>
      expect(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
    )
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
    await fireEvent.click(toolbar().getByRole("button", { name: "View" }))
    flush()
    mocks.confirm.mockResolvedValueOnce(true)
    await fireEvent.click(
      toolbar().getByRole("button", { name: "New workbook" })
    )
    flush()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(firstRow().queryByRole("button", { name: "A1: 42" })).toBeNull()
    )
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(
      previewBar().getByRole("button", { name: "Save workbook to Library" })
    ).toBeDisabled()
  })
  it("keeps malformed legacy validation recovery view-only", async () => {
    const content =
      "```univer\n" +
      JSON.stringify({
        id: "one",
        styles: {},
        sheetOrder: ["one"],
        sheets: {
          one: { name: "Keep", cellData: { 0: { 0: { v: "Recover me" } } } },
        },
        resources: [{ name: "SHEET_DATA_VALIDATION_PLUGIN", data: "{broken" }],
      }) +
      "\n```"
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="legacy"
        initialContent={content}
        artifactRevision={1}
      />
    ))
    await waitFor(() =>
      expect(
        firstRow().getByRole("button", { name: "A1: Recover me" })
      ).toBeVisible()
    )
    expect(
      screen.getByText(/validation rules could not be recovered/)
    ).toBeVisible()
    expect(
      previewBar().getByRole("button", { name: "Save workbook to Library" })
    ).toBeDisabled()
    expect(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    ).toBeDisabled()
    await fireEvent.click(
      sheetTabs().getByRole("button", { name: "Add sheet" })
    )
    flush()
    expect(sheetTabs().queryByRole("button", { name: "Sheet2" })).toBeNull()
    expect(mocks.upload).not.toHaveBeenCalled()
  })
  it("blocks Library writes for a read-only file", async () => {
    const save = mount(false)
    await waitFor(() =>
      expect(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
    )
    expect(save).toBeDisabled()
    await fireEvent.click(save)
    flush()
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("keeps upload failures retryable without writing the Library entry", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("QA disconnected"))
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    flush()
    await waitFor(() =>
      expect(screen.getByText(/^Couldn't save the spreadsheet/)).toBeVisible()
    )
    expect(mocks.update).not.toHaveBeenCalled()
    expect(save).toBeEnabled()
    await fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: "qa-workbook", baseRevision: 3 })
    )
    await waitFor(() => expect(save).toBeEnabled())
  })
  it("does not write after access is revoked during an upload", async () => {
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    let finish!: (value: { fileURL: string; fileID: string }) => void
    mocks.upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1))
    setGraph({ ready: true, canWrite: false, kgID: "" })
    flush()
    finish({ fileURL: "https://example.com/qa.xlsx", fileID: "qa-file" })
    await waitFor(() =>
      expect(screen.getByText(/write access changed/i)).toBeVisible()
    )
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("does not offer AI editing for a read-only file", async () => {
    mount(false)
    await waitFor(() =>
      expect(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
    )
    expect(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    ).toBeDisabled()
  })
  it.each([
    [
      "a refusal",
      () =>
        Promise.reject(
          new DittoHTTPError(503, "HTTP 503: raw words", {
            payload: { code: "prompt_unavailable", message: "raw words" },
          })
        ),
      "The AI help isn't available right now. Please try again in a few minutes.",
    ],
    [
      "a timeout",
      () =>
        Promise.reject(new DOMException("raw words timed out", "TimeoutError")),
      /^Nothing was lost\./,
    ],
    [
      "a lost connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      /^Check your connection/,
    ],
    [
      "an answer that broke off",
      () =>
        Promise.reject(
          new DocumentAssistantValidationError("response_incomplete")
        ),
      /^Ditto returned an incomplete edit\./,
    ],
    [
      "a request that is too large",
      () =>
        Promise.reject(
          new DocumentAssistantValidationError("document_too_large")
        ),
      "This workbook is too large for one AI request. Use a smaller workbook.",
    ],
    [
      "an answer that is no JSON",
      () => Promise.resolve('{"type":"answer","message":"raw "words""}'),
      /^Ditto returned an incomplete edit\./,
    ],
    [
      "an answer of another shape",
      () => Promise.resolve('{"type":"raw words"}'),
      /^Ditto couldn't prepare that edit\./,
    ],
    [
      "an edit of a sheet that isn't there",
      () =>
        Promise.resolve(
          '{"type":"proposal","title":"T","message":"M","edits":[{"sheet":"raw words","address":"A1","value":1}]}'
        ),
      /^Ditto couldn't prepare that edit\./,
    ],
  ] as const)("puts %s in plain words", async (_name, answer, words) => {
    mocks.request.mockImplementationOnce(answer)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Send editing request" })
    )
    flush()
    await waitFor(() => expect(screen.getByText(words)).toBeVisible())
    expect(
      screen.queryByText(/HTTP|503|raw words|JSON|Failed to fetch|worksheet:/)
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull()
    // The instruction is back in the box, and only there.
    expect(
      screen.getByRole("textbox", { name: "Document editing instructions" })
    ).toHaveValue("Set A1 to 99")
    expect(screen.queryByRole("log")).toBeNull()
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({ json: true })
    )
  })
  const ask = async (words: string) => {
    await fireEvent.input(
      panel().getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: words } }
    )
    flush()
    await fireEvent.click(
      await panel().findByRole("button", { name: "Send editing request" })
    )
    flush()
  }
  it("shows a stopped request once when it is sent again", async () => {
    mocks.request.mockImplementationOnce(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        })
    )
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
    await ask("What is in A1?")
    await fireEvent.click(
      await panel().findByRole("button", { name: "Stop editing request" })
    )
    flush()
    await waitFor(() =>
      expect(
        panel().getByRole("textbox", { name: "Document editing instructions" })
      ).toHaveValue("What is in A1?")
    )
    expect(panel().queryByRole("log")).toBeNull()
    mocks.request.mockResolvedValueOnce('{"type":"answer","message":"Nothing"}')
    await ask("What is in A1?")
    await waitFor(() => expect(panel().getByText("Nothing")).toBeVisible())
    expect(panel().getAllByText("What is in A1?")).toHaveLength(1)
  })
  const box = () =>
    panel().getByRole("textbox", { name: "Document editing instructions" })
  const openAssistant = async () => {
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
  }
  it.each(["stopped", "failed"])(
    "shows a request while it runs, and keeps a %s one beside new words",
    async (how) => {
      let fail!: (cause: Error) => void
      mocks.request.mockImplementationOnce(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            fail = reject
            signal.addEventListener("abort", () => reject(signal.reason))
          })
      )
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      await openAssistant()
      await ask("First question")
      await waitFor(() =>
        expect(
          within(panel().getByRole("log")).getByText("First question")
        ).toBeVisible()
      )
      expect(box()).toHaveValue("")
      await fireEvent.input(box(), { target: { value: "Something new" } })
      flush()
      if (how === "stopped")
        await fireEvent.click(
          panel().getByRole("button", { name: "Stop editing request" })
        )
      else fail(new TypeError("Failed to fetch"))
      const retry = await panel().findByRole("button", { name: "Retry" })
      expect(panel().getAllByText("First question")).toHaveLength(1)
      expect(box()).toHaveValue("Something new")

      mocks.request.mockResolvedValueOnce(
        '{"type":"answer","message":"The answer"}'
      )
      await fireEvent.click(retry)
      await waitFor(() => expect(panel().getByText("The answer")).toBeVisible())
      expect(panel().queryByRole("button", { name: "Retry" })).toBeNull()
      expect(panel().getAllByText("First question")).toHaveLength(1)
      expect(box()).toHaveValue("Something new")
    }
  )
  it("says at once that there is no connection, and sends nothing later", async () => {
    mocks.request.mockRejectedValue(new TypeError("Failed to fetch"))
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await openAssistant()
    onlineManager.setOnline(false)
    try {
      await ask("Set A1 to 99")
      await waitFor(() =>
        expect(panel().getByText(/^Check your connection/)).toBeVisible()
      )
      await waitFor(() => expect(box()).toHaveValue("Set A1 to 99"))
    } finally {
      onlineManager.setOnline(true)
    }
    await client.resumePausedMutations()
    expect(client.isMutating()).toBe(0)
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })
  it("shows Stop at once, and keeps nothing of a request for an account that is gone", async () => {
    const answer = Promise.withResolvers<string>()
    mocks.request.mockReturnValueOnce(answer.promise)
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await openAssistant()
    await ask("First question")
    await fireEvent.click(
      await panel().findByRole("button", { name: "Stop editing request" })
    )
    flush()
    // The request itself has not ended yet.
    expect(client.isMutating()).toBe(1)
    expect(panel().queryByText("Working on your edit…")).toBeNull()

    setGraph({ ready: false, canWrite: false, kgID: "elsewhere" })
    flush()
    answer.reject(new Error("too late"))
    await waitFor(() => expect(client.isMutating()).toBe(0))
    setGraph({ ready: true, canWrite: true, kgID: "elsewhere" })
    flush()
    await waitFor(() => expect(save).toBeEnabled())
    await openAssistant()
    expect(box()).toHaveValue("")
    expect(panel().queryByText("First question")).toBeNull()
    expect(panel().queryByRole("alert")).toBeNull()
  })
  it("takes no request along to another workbook", async () => {
    const answer = Promise.withResolvers<string>()
    mocks.request.mockReturnValueOnce(answer.promise)
    const [artifactId, setArtifactId] = createSignal("one")
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId={artifactId()}
        artifactRevision={3}
        canSave
      />
    ))
    const assistantButton = () =>
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    await waitFor(() => expect(assistantButton()).toBeEnabled())
    await openAssistant()
    await ask("About the first one")
    await panel().findByRole("button", { name: "Stop editing request" })
    await fireEvent.input(box(), { target: { value: "More of it" } })
    setArtifactId("two")
    flush()
    await waitFor(() =>
      expect(document.querySelector(".document-assistant-sheet")).toBeNull()
    )
    answer.reject(new Error("too late"))
    await waitFor(() => expect(client.isMutating()).toBe(0))
    await waitFor(() => expect(assistantButton()).toBeEnabled())
    await openAssistant()
    expect(box()).toHaveValue("")
    expect(panel().queryByText("About the first one")).toBeNull()
  })
  it("rejects AI results after cells changed during the request", async () => {
    let finish!: (value: string) => void
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Send editing request" })
    )
    flush()
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
      hidden: true,
    })
    await fireEvent.input(input, { target: { value: "7" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    finish(
      JSON.stringify({
        type: "proposal",
        title: "QA",
        message: "Change A1",
        edits: [{ sheet: "Sheet1", address: "A1", value: 99 }],
      })
    )
    await waitFor(() =>
      expect(
        screen.getAllByText(/workbook changed while Ditto was working/i).length
      ).toBeGreaterThan(0)
    )
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull()
  })
  it("keeps cells after a failed Library save and component reopen", async () => {
    mocks.update.mockRejectedValueOnce(new Error("QA save failed"))
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "42" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await waitFor(() => expect(screen.getByText("Saved locally")).toBeVisible())
    await fireEvent.click(save)
    flush()
    await waitFor(() =>
      expect(screen.getByText(/^Couldn't save the spreadsheet/)).toBeVisible()
    )
    cleanup()
    const nextSave = mount()
    await waitFor(() => expect(nextSave).toBeEnabled())
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
  })
  it.each(["qa-workbook", undefined])(
    "recovers imported edits after remount under artifact scope %s and saves a copy",
    async (artifactId) => {
      const imported = newWorkbook()
      imported.worksheets[0].getCell("A1").value = 12
      const bytes = await imported.xlsx.writeBuffer()
      const file = new File([bytes], "Imported.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
      Object.defineProperty(file, "arrayBuffer", {
        value: async () => bytes,
      })
      const open = (artifactRevision: number) =>
        render(() => (
          <WorkbookEditor
            onBack={() => {}}
            artifactId={artifactId}
            artifactAgentId="qa-agent"
            artifactRevision={artifactRevision}
            initialFilename="Original.xlsx"
          />
        ))
      open(3)
      await waitFor(() =>
        expect(
          previewBar().getByRole("button", {
            name: /Save workbook(?: copy)? to Library/,
          })
        ).toBeEnabled()
      )
      await fireEvent.change(screen.getByLabelText("Open Excel workbook"), {
        target: { files: [file] },
      })
      flush()
      await waitFor(() =>
        expect(firstRow().getByRole("button", { name: "A1: 12" })).toBeVisible()
      )
      const input = formulaBar().getByRole("textbox", {
        name: "Selected cell value or formula",
      })
      await fireEvent.input(input, { target: { value: "71" } })
      flush()
      await fireEvent.keyDown(input, { key: "Enter" })
      flush()
      await waitFor(() =>
        expect(screen.getByText("Saved locally")).toBeVisible()
      )
      cleanup()
      // A Library revision change must not discard an imported local copy or
      // attach its contents to that remote revision for an overwrite.
      open(4)
      await waitFor(() =>
        expect(firstRow().getByRole("button", { name: "A1: 71" })).toBeVisible()
      )
      expect(screen.getByText("Imported.xlsx")).toBeVisible()
      const save = previewBar().getByRole("button", {
        name: /Save workbook(?: copy)? to Library/,
      })
      expect(save).toBeEnabled()
      await fireEvent.click(save)
      flush()
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
      expect(mocks.update).not.toHaveBeenCalled()
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "qa-agent",
          title: "Imported.xlsx",
        })
      )
      await waitFor(() => expect(save).toBeEnabled())
      await fireEvent.click(save)
      flush()
      await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "qa-agent",
          artifactId: "qa-copy",
          baseRevision: 1,
        })
      )
      expect(mocks.create).toHaveBeenCalledTimes(1)
    }
  )
  it("does not clear a cell when the clipboard has no plain text", async () => {
    await seedDraft(3, false)
    mount()
    const cell = await waitFor(() =>
      firstRow().getByRole("button", { name: "A1: 42" })
    )
    await fireEvent.paste(cell, {
      clipboardData: { getData: () => "" },
    })
    flush()
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
    expect(
      toolbar().queryByRole("button", { name: "Undo workbook changes" })
    ).toBeDisabled()
  })
  it("counts typed money and percentages and keeps their look", async () => {
    await seedDraft(3, false)
    mount()
    await waitFor(() => firstRow().getByRole("button", { name: "A1: 42" }))
    const bar = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    const type = async (cell: RegExp, text: string) => {
      await fireEvent.click(firstRow().getByRole("button", { name: cell }))
      flush()
      await fireEvent.input(bar, { target: { value: text } })
      flush()
      await fireEvent.blur(bar)
      flush()
    }
    await type(/^A1:/, "50%")
    await type(/^B1:/, "$1,200")
    await type(/^C1:/, "=SUM(A1:B1)")
    expect(firstRow().getByRole("button", { name: "A1: 50%" })).toBeVisible()
    expect(firstRow().getByRole("button", { name: "B1: $1,200" })).toBeVisible()
    expect(firstRow().getByRole("button", { name: "C1: 1200.5" })).toBeVisible()
    // A percentage is edited as one: 60 typed over 50% is 60%, not 6000%.
    await fireEvent.click(firstRow().getByRole("button", { name: "A1: 50%" }))
    flush()
    expect(bar).toHaveValue("50%")
    await type(/^A1:/, "60")
    expect(firstRow().getByRole("button", { name: "A1: 60%" })).toBeVisible()
    expect(firstRow().getByRole("button", { name: "C1: 1200.6" })).toBeVisible()
  })
  it("does not copy a read-only cell when Cut is pressed", async () => {
    await seedDraft(3, false)
    mount(false)
    const cell = await waitFor(() =>
      firstRow().getByRole("button", { name: "A1: 42" })
    )
    const setData = vi.fn()
    await fireEvent.cut(cell, { clipboardData: { setData } })
    flush()
    expect(setData).not.toHaveBeenCalled()
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
  })
  it("prevents new AI requests when write access is revoked", async () => {
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    )
    flush()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    flush()
    expect(
      screen.getByRole("button", { name: "Send editing request" })
    ).toBeEnabled()
    setGraph({ ready: true, canWrite: false, kgID: "" })
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit with Ditto" })
      ).toBeNull()
    )
    expect(
      previewBar().getByRole("button", { name: "Edit with Ditto" })
    ).toBeDisabled()
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it("downloads the latest source instead of reopening a clean stale cache", async () => {
    await seedDraft(3, false)
    const latest = newWorkbook()
    latest.worksheets[0].getCell("A1").value = 99
    const bytes = await latest.xlsx.writeBuffer()
    const fetchSource = vi
      .fn()
      .mockImplementation(() => new Response(new Uint8Array(bytes)))
    vi.stubGlobal("fetch", fetchSource)
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={4}
        initialFilename="QA.xlsx"
        initialURL="https://example.com/latest.xlsx"
      />
    ))
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 99" })).toBeVisible()
    )
    expect(fetchSource).toHaveBeenCalledTimes(1)
  })
  it("opens a spreadsheet another member saved through its Library file", async () => {
    const theirs = newWorkbook()
    theirs.worksheets[0].getCell("A1").value = 7
    const bytes = await theirs.xlsx.writeBuffer()
    mocks.shared.mockResolvedValue(new Response(new Uint8Array(bytes)))
    const fetchSource = vi.fn()
    vi.stubGlobal("fetch", fetchSource)
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactAgentId="agent-1"
        artifactRevision={4}
        initialFilename="QA.xlsx"
        initialURL="https://example.com/other-user/latest.xlsx"
      />
    ))
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 7" })).toBeVisible()
    )
    expect(mocks.shared).toHaveBeenCalledExactlyOnceWith(
      "agent-1",
      "qa-workbook",
      { kg: mocks.graph().kgID }
    )
    expect(fetchSource).not.toHaveBeenCalled()
  })
  it("uses a source workbook instead of an older embedded legacy snapshot", async () => {
    const latest = newWorkbook()
    latest.worksheets[0].getCell("A1").value = 99
    const bytes = await latest.xlsx.writeBuffer()
    const fetchSource = vi
      .fn()
      .mockImplementation(() => new Response(new Uint8Array(bytes)))
    vi.stubGlobal("fetch", fetchSource)
    const legacy = {
      id: "old",
      sheetOrder: ["old"],
      styles: {},
      sheets: {
        old: { name: "Sheet1", cellData: { 0: { 0: { v: 12 } } } },
      },
    }
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={4}
        initialContent={`\`\`\`univer\n${JSON.stringify(legacy)}\n\`\`\``}
        initialFilename="QA.xlsx"
        initialURL="https://example.com/latest.xlsx"
      />
    ))
    await waitFor(() =>
      expect(firstRow().getByRole("button", { name: "A1: 99" })).toBeVisible()
    )
    expect(fetchSource).toHaveBeenCalledTimes(1)
  })
  it.each([3, undefined])(
    "preserves a dirty draft from revision %s without writing over the current Library version",
    async (base) => {
      await seedDraft(base, true)
      const fetchSource = vi.fn()
      vi.stubGlobal("fetch", fetchSource)
      render(() => (
        <WorkbookEditor
          onBack={() => {}}
          artifactId="qa-workbook"
          artifactRevision={4}
          initialFilename="Renamed.xlsx"
          initialURL="https://example.com/latest.xlsx"
        />
      ))
      await waitFor(() =>
        expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
      )
      expect(
        previewBar().getByRole("button", { name: "Save workbook to Library" })
      ).toBeDisabled()
      expect(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
      expect(screen.getByText(/Library version changed/i)).toBeVisible()
      expect(fetchSource).not.toHaveBeenCalled()
      expect(mocks.upload).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    }
  )
  it("takes a rename without reloading, and saves edits onto it", async () => {
    const [file, setFile] = createSignal({ revision: 3, name: "QA.xlsx" })
    const content = "# QA.xlsx"
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={file().revision}
        initialFilename={file().name}
        initialContent={content}
      />
    ))
    const save = previewBar().getByRole("button", {
      name: "Save workbook to Library",
    })
    await waitFor(() => expect(save).toBeEnabled())
    const formula = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(formula, { target: { value: "Keep me" } })
    await fireEvent.blur(formula)
    await waitFor(() => expect(screen.getByText("Saved locally")).toBeVisible())

    setFile({ revision: 4, name: "Budget.xlsx" })
    flush()
    expect(previewBar().getByText("Budget.xlsx")).toBeVisible()
    expect(screen.queryByText(/Library version changed/i)).toBeNull()
    expect(
      firstRow().getByRole("button", { name: "A1: Keep me" })
    ).toBeVisible()
    expect(
      toolbar().getByRole("button", { name: "Undo workbook changes" })
    ).toBeEnabled()

    await fireEvent.click(save)
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce())
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ baseRevision: 4, title: "Budget.xlsx" })
    )
  })
  it("holds unsaved edits back when a rename skipped a revision", async () => {
    const [revision, setRevision] = createSignal(3)
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={revision()}
        initialFilename="QA.xlsx"
        initialContent="# QA.xlsx"
      />
    ))
    const save = previewBar().getByRole("button", {
      name: "Save workbook to Library",
    })
    await waitFor(() => expect(save).toBeEnabled())
    const formula = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(formula, { target: { value: "Mine" } })
    await fireEvent.blur(formula)
    // Revision 4 was someone else's edit, and this response has no body.
    setRevision(5)
    flush()
    expect(screen.getByText(/Library version changed/i)).toBeVisible()
    expect(save).toBeDisabled()
  })
  it("shows the file's title and actions, but names an unsaved copy itself", async () => {
    await seedDraft(3, true, {
      isCopy: true,
      sourceIdentity: JSON.stringify(["artifact", "main", "qa-workbook"]),
    })
    const [renaming, setRenaming] = createSignal(false)
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={3}
        initialFilename="Library.xlsx"
        fileTitle={() => <button>Rename Library.xlsx</button>}
        fileActions={() => <button>More</button>}
        renamingFile={renaming()}
      />
    ))
    expect(previewBar().getByRole("button", { name: "More" })).toBeVisible()
    await waitFor(() => expect(previewBar().getByText("QA.xlsx")).toBeVisible())
    expect(previewBar().queryByText("Rename Library.xlsx")).toBeNull()
    // Renaming the original from the actions menu still needs its field.
    setRenaming(true)
    flush()
    expect(previewBar().getByText("Rename Library.xlsx")).toBeVisible()
  })
  it("holds a dirty open workbook when another revision arrives", async () => {
    const [remoteRevision, setRemoteRevision] = createSignal(3)
    render(() => (
      <WorkbookEditor
        onBack={() => {}}
        artifactId="qa-workbook"
        artifactRevision={remoteRevision()}
      />
    ))
    await waitFor(() =>
      expect(
        previewBar().getByRole("button", { name: "Save workbook to Library" })
      ).toBeEnabled()
    )
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "42" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    setRemoteRevision(4)
    flush()
    await waitFor(() =>
      expect(
        previewBar().getByRole("button", { name: "Save workbook to Library" })
      ).toBeDisabled()
    )
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  describe("failures in plain words", () => {
    const alert = () => screen.findByRole("alert")
    const offline = () => new TypeError("Failed to fetch")
    it.each([
      [
        "the upload can't reach the server",
        () => mocks.upload.mockResolvedValueOnce(offline()),
        "Couldn't save the spreadsheet to your Library. Check your connection and try again.",
      ],
      [
        "the connection drops after the upload",
        () => mocks.update.mockRejectedValueOnce(offline()),
        "Couldn't save the spreadsheet to your Library. Check your connection and try again.",
      ],
      [
        "the server fails",
        () =>
          mocks.upload.mockResolvedValueOnce(
            new DittoHTTPError(500, "HTTP 500: raw words")
          ),
        /^Couldn't save the spreadsheet to your Library\. (?!.*(raw words|500))\S+/,
      ],
    ])("says so when %s, and saves on the next try", async (_, fail, words) => {
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      fail()
      await fireEvent.click(save)
      expect(await alert()).toHaveTextContent(words)
      await waitFor(() => expect(save).toBeEnabled())
      await fireEvent.click(save)
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
      await waitFor(() =>
        expect(previewBar().getByText("Saved to Library")).toBeVisible()
      )
    })
    it("calls a newer Library version a conflict, not a failure to repeat", async () => {
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      mocks.update.mockRejectedValueOnce(
        new DittoHTTPError(409, "HTTP 409: raw words")
      )
      await fireEvent.click(save)
      expect(await alert()).toHaveTextContent(/^The Library version changed\./)
      expect(save).toBeDisabled()
    })
    it.each([
      [
        () => Promise.reject(offline()),
        "Couldn't open the spreadsheet. Check your connection, then close the file and open it again.",
      ],
      [
        () => Promise.resolve(new Response("", { status: 403 })),
        "Could not download the workbook. Reopen it from Library to refresh its link.",
      ],
    ])("explains a spreadsheet that can't be opened", async (answer, words) => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      vi.stubGlobal("fetch", vi.fn(answer))
      render(() => (
        <WorkbookEditor
          onBack={() => {}}
          artifactId="qa-workbook"
          artifactRevision={3}
          initialURL="https://example.com/qa.xlsx"
        />
      ))
      expect(await alert()).toHaveTextContent(words)
    })
    it.each([
      [
        new Error("raw words"),
        "Couldn't open this file. Make sure it's an Excel workbook (.xlsx) and try again.",
      ],
      [
        new WorkbookError("Choose an .xlsx workbook under 20 MB."),
        "Choose an .xlsx workbook under 20 MB.",
      ],
    ])("explains a file that can't be imported", async (failure, words) => {
      vi.spyOn(workbookEngine, "readWorkbook").mockRejectedValueOnce(failure)
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      const file = new File(["x"], "QA.xlsx")
      Object.defineProperty(file, "arrayBuffer", {
        value: async () => new ArrayBuffer(1),
      })
      await fireEvent.change(screen.getByLabelText("Open Excel workbook"), {
        target: { files: [file] },
      })
      expect(await alert()).toHaveTextContent(words)
    })
    it("explains a download that fails", async () => {
      vi.spyOn(workbookEngine, "writeWorkbook").mockRejectedValueOnce(
        new Error("raw words")
      )
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      await fireEvent.click(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      )
      expect(await alert()).toHaveTextContent(
        "Couldn't download the spreadsheet. Try again."
      )
    })
    it("keeps the reason when saving would spoil a formula's result", async () => {
      const book = newWorkbook()
      book.worksheets[0].getCell("A1").value = {
        formula: "NOSUCHFUNCTION(1)",
        result: 7,
      }
      const refused = await workbookEngine.writeWorkbook(book).catch((e) => e)
      const save = mount()
      await waitFor(() => expect(save).toBeEnabled())
      const write = vi
        .spyOn(workbookEngine, "writeWorkbook")
        .mockRejectedValue(refused)
      const words = /^Cannot safely export Sheet1!A1: /
      await fireEvent.click(save)
      expect(await alert()).toHaveTextContent(words)
      expect(mocks.upload).not.toHaveBeenCalled()
      await fireEvent.click(
        previewBar().getByRole("button", { name: "Download Excel workbook" })
      )
      await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
      expect(await alert()).toHaveTextContent(words)
    })
  })
  it("uses the acknowledged revision for the next save", async () => {
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2))
    expect(mocks.update.mock.calls[1][0].baseRevision).toBe(4)
    await waitFor(() => expect(save).toBeEnabled())
  })
  it("blocks undo after write access is revoked", async () => {
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = formulaBar().getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "42" } })
    flush()
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    setGraph({ ready: true, canWrite: false, kgID: "" })
    flush()
    await waitFor(() =>
      expect(
        toolbar().getByRole("button", { name: "Undo workbook changes" })
      ).toBeDisabled()
    )
    await fireEvent.keyDown(input, { key: "z", ctrlKey: true })
    flush()
    expect(firstRow().getByRole("button", { name: "A1: 42" })).toBeVisible()
  })
})
