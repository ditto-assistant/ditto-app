import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { useMutation } from "@tanstack/solid-query"
import {
  ArrowLeft,
  Bold,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  FolderOpen,
  Italic,
  PanelRight,
  Plus,
  Redo2,
  Search,
  Underline,
  Undo2,
  WandSparkles,
  X,
} from "lucide-solid"
import ExcelJS from "exceljs"
import { fetchWorkbookSource } from "./workbookFile"
import { uploadFile } from "@/api/userContent"
import {
  useCreateAgentArtifact,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useFailedInstructions } from "@/hooks/useFailedInstructions"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import {
  DocumentAssistantValidationError,
  documentAssistantValidationMessage,
} from "@/lib/documentAssistant"
import { isConnectionError, notifyError, toUserFacingError } from "@/lib/errors"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { requestDocumentAssistant } from "@/api/documentAssistant"
import { downloadBlob } from "@/lib/artifactDownloads"
import { XLSX_CONTENT_TYPE } from "@/lib/workbookArtifact"
import DocumentAssistantSheet, {
  type DocumentAssistantReviewVariant,
} from "../artifacts/DocumentAssistantSheet"
import {
  applyEdits,
  calculateWorkbook,
  cellEditText,
  cellInput,
  clipboardRange,
  columnName,
  editDimensions,
  newWorkbook,
  parseCellInput,
  parseClipboardGrid,
  parseWorkbookResponse,
  readWorkbook,
  safeCellText,
  sortCellRange,
  WORKBOOK_SYSTEM_PROMPT,
  workbookContext,
  workbookLibrarySnapshot,
  type WorkbookResponse,
  WorkbookTooLargeError,
  writeWorkbook,
} from "./workbookEngine"
import {
  legacyWorkbookRecoveryWarning,
  parseLegacyWorkbook,
  recoverLegacyWorkbook,
} from "./legacyWorkbookSnapshot"
import { cellFontName, cellFontStack } from "./workbookFonts"
import {
  openWorkbookSession,
  readStoredWorkbook,
  WorkbookDeletedError,
  workbookSlot,
  writeStoredWorkbook,
} from "./workbookDrafts"
import {
  fillCellRange,
  parseRangeAddress,
  summarizeRange,
} from "./workbookOperations"
import { WorkbookError } from "./workbookError"
import { renameSheet, sheetNameTaken } from "./workbookSheets"
import {
  formatNumber,
  isPercentCell,
  parseFormattedNumber,
} from "./workbookNumbers"
import "../artifacts/DocumentEditor.css"
import "./WorkbookWorkflowPreview.css"

const escapeHTML = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!
  )
/** A failure whose message is already written for the person, in their language. */
class WorkbookAssistantError extends Error {}
const firstRowFrozen = (sheet: ExcelJS.Worksheet): boolean => {
  const view = sheet.views?.[0]
  return view?.state === "frozen" && !!view.ySplit
}
/** Runs read, and says what its failure means in place of a parser's own words. */
function readable<T>(read: () => T, message: (cause: unknown) => string): T {
  try {
    return read()
  } catch (cause) {
    throw new WorkbookAssistantError(message(cause), { cause })
  }
}
/** Workbook values and AI patches are real; storage is explicitly local to this browser. */
export default function WorkbookEditor(props: {
  onBack: () => void
  initialContent?: string
  initialURL?: string
  initialFilename?: string
  /** Stable read-source identity; never a writable Library artifact target. */
  sourceId?: string
  artifactId?: string
  artifactAgentId?: string
  artifactRevision?: number
  canSave?: boolean
  /**
   * The file viewer's own title, file actions button and actions menu. The
   * workbook covers the viewer's header, so it shows them in its own.
   */
  fileTitle?: () => JSX.Element
  fileActions?: () => JSX.Element
  fileMenu?: () => JSX.Element
  /** The file's name is being edited, so its title shows even over a copy. */
  renamingFile?: boolean
}) {
  const { user } = useAuth()
  const { requestConfirmation } = useConfirmationDialog()
  const session = openWorkbookSession()
  let replacementPending = false
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const graph = useActiveGraphState()
  const [recoveryWarning, setRecoveryWarning] = createSignal<string>()
  const [localRecoveryNotice, setLocalRecoveryNotice] = createSignal(false)
  const canWrite = () =>
    graph().ready &&
    graph().canWrite &&
    props.canSave !== false &&
    !recoveryWarning()
  const createArtifact = useCreateAgentArtifact({ failOffline: true })
  const updateArtifact = useUpdateAgentArtifactContent({ failOffline: true })
  const [cloudSaving, setCloudSaving] = createSignal(false)
  const [book, setBook] = createSignal(newWorkbook())
  const [revision, setRevision] = createSignal(0)
  const [baseRevision, setBaseRevision] = createSignal<number | undefined>(
    props.artifactRevision
  )
  const [dirty, setDirty] = createSignal(false)
  const [saveConflict, setSaveConflict] = createSignal(false)
  let hydratedScope = ""
  let baseContent: string | undefined
  const conflictMessage =
    "The Library version changed. Your edits are safe locally. Download a copy before reopening the latest version."
  const [name, setName] = createSignal("Untitled.xlsx")
  const [sheetName, setSheetName] = createSignal("Sheet1")
  const [selected, setSelected] = createSignal({ row: 1, column: 1 })
  const t = useT()
  const [rangeEnd, setRangeEnd] = createSignal({ row: 1, column: 1 })
  const [filterText, setFilterText] = createSignal("")
  const [filterColumn, setFilterColumn] = createSignal(1)
  const [sheetTitle, setSheetTitle] = createSignal("")
  let adoptedDraftScope = ""
  let acknowledgedSource = ""
  let acknowledgedScope = ""
  let dragging = false
  let draggedRange = false
  const [rowStart, setRowStart] = createSignal(1)
  // Text being typed in the value bar. It counts only while `editing`.
  const [draft, setDraft] = createSignal("")
  const [editing, setEditing] = createSignal(false)
  const [assistant, setAssistant] = createSignal(false)
  const [outline, setOutline] = createSignal(false)
  const [prompt, setPrompt] = createSignal("")
  const [error, setError] = createSignal("")
  const [status, setStatus] = createSignal(
    props.artifactId ? "" : "Local workbook"
  )
  const [loading, setLoading] = createSignal(true)
  const [hydrated, setHydrated] = createSignal(false)
  const [messages, setMessages] = createSignal<
    Array<{ role: "user" | "assistant"; content: string }>
  >([])
  const [proposal, setProposal] = createSignal<Extract<
    WorkbookResponse,
    { type: "proposal" }
  > | null>(null)
  const [proposalRevision, setProposalRevision] = createSignal(-1)
  const [applied, setApplied] = createSignal(false)
  const [undoStack, setUndoStack] = createSignal<ExcelJS.Workbook["model"][]>(
    []
  )
  const [redoStack, setRedoStack] = createSignal<ExcelJS.Workbook["model"][]>(
    []
  )
  const [isCopy, setIsCopy] = createSignal(false)
  const [copyArtifactId, setCopyArtifactId] = createSignal<string>()
  const [validationList, setValidationList] = createSignal("")
  const [toolTab, setToolTab] = createSignal("format")
  const [nameBox, setNameBox] = createSignal("")
  const [findText, setFindText] = createSignal("")
  const [findOpen, setFindOpen] = createSignal(false)
  const [findInput, setFindInput] = createSignal<HTMLInputElement>()
  const [findReturnFocus, setFindReturnFocus] = createSignal<HTMLElement>()
  const [resizePreview, setResizePreview] = createSignal<{
    column: number
    pixels: number
  } | null>(null)
  let resizeStart: { column: number; x: number; pixels: number } | undefined
  const [freezeFirstRow, setFreezeFirstRow] = createSignal(false)
  let fileInput: HTMLInputElement | undefined
  let controller: AbortController | undefined
  let version = 0
  let restoreVersion = 0
  let persistence = Promise.resolve()
  const sourceIdentity = () =>
    JSON.stringify(
      props.artifactId
        ? ["artifact", props.artifactAgentId ?? "main", props.artifactId]
        : props.sourceId
          ? ["attachment", props.sourceId]
          : ["new"]
    )
  const scope = () =>
    workbookSlot({
      uid: user()?.uid,
      kgID: graph().kgID,
      artifactId: props.artifactId,
      sourceId: props.sourceId,
    })
  // Taking back a refused edit builds the sheets anew. That is no new revision:
  // the cells are as they were, and what was saved or proposed still fits them.
  const [takenBack, setTakenBack] = createSignal(0)
  const currentSheet = createMemo(() => {
    revision()
    takenBack()
    return book().getWorksheet(sheetName()) ?? book().worksheets[0]
  })
  const sheets = createMemo(() => {
    revision()
    takenBack()
    return book().worksheets.filter((sheet) => sheet.state === "visible")
  })
  const calculated = createMemo(() => {
    revision()
    return calculateWorkbook(book())
  })
  const range = () => ({
    top: Math.min(selected().row, rangeEnd().row),
    bottom: Math.max(selected().row, rangeEnd().row),
    left: Math.min(selected().column, rangeEnd().column),
    right: Math.max(selected().column, rangeEnd().column),
  })
  const inRange = (row: number, column: number) => {
    const r = range()
    return (
      row >= r.top && row <= r.bottom && column >= r.left && column <= r.right
    )
  }
  const rangeLabel = () => {
    const r = range()
    return `${columnName(r.left)}${r.top}${r.top === r.bottom && r.left === r.right ? "" : `:${columnName(r.right)}${r.bottom}`}`
  }
  const address = () => `${columnName(selected().column)}${selected().row}`
  const selectedCell = () => currentSheet().getCell(address())
  const editText = (row: number, column: number) => {
    revision()
    const cell = currentSheet().findCell(row, column)
    return cell ? cellEditText(cell) : ""
  }
  const value = (row: number, column: number) => {
    revision()
    const found = currentSheet().findCell(row, column)
    if (!found) return ""
    const cell = found.isMerged ? found.master : found
    if (cell.value == null) return ""
    const result =
      cell.type === ExcelJS.ValueType.Formula
        ? (calculated().get(`${currentSheet().name}!${cell.address}`) ??
          "#VALUE!")
        : cell.value
    const formatted = formatNumber(result, cell.numFmt)
    if (formatted !== undefined) return formatted
    return cell.type === ExcelJS.ValueType.Formula
      ? String(result)
      : safeCellText(cell)
  }
  /**
   * What the value bar shows: the text being typed, or else what the selected
   * cell holds now. Never a stored copy of the cell, which a sort or a deleted
   * row would leave behind, and the next edit would then write back.
   */
  const input = () =>
    editing() ? draft() : editText(selected().row, selected().column)
  /** The option a dropdown cell holds: "$5" as it looks, or its bare value. */
  const dropdownValue = () => {
    const { row, column } = selected()
    const shown = value(row, column)
    return String(selectedCell().dataValidation?.formulae?.[0] ?? "")
      .slice(1, -1)
      .split(",")
      .includes(shown)
      ? shown
      : editText(row, column)
  }
  // Of its own, so that Stop shows at once and not when the request has ended.
  const [asking, setAsking] = createSignal(false)
  const stop = () => {
    version++
    controller?.abort()
    controller = undefined
    setAsking(false)
  }
  const failed = useFailedInstructions()
  // Which workbook the instructions are for; one that comes back late belongs to the old one.
  let assistantFile = 0
  let assistantScope = ""
  const clearInstructions = () => {
    assistantFile++
    setPrompt("")
    failed.clear()
  }
  const ai = useMutation(() => ({
    mutationFn: async (request: {
      instruction: string
      context: string
      user: NonNullable<ReturnType<typeof user>>
      signal: AbortSignal
    }) =>
      requestDocumentAssistant({
        user: request.user,
        systemPrompt: WORKBOOK_SYSTEM_PROMPT,
        prompt: JSON.stringify({
          instruction: request.instruction,
          workbook: JSON.parse(request.context),
        }),
        signal: request.signal,
        json: true,
      }),
    retry: false,
    gcTime: 0,
    networkMode: "always" as const,
  }))
  const persist = (quiet = false) => {
    const key = scope(),
      currentRevision = revision(),
      record = {
        sourceIdentity: sourceIdentity(),
        name: name(),
        model: structuredClone(book().model),
        baseRevision: baseRevision(),
        dirty: dirty(),
        isCopy: isCopy(),
        copyArtifactId: copyArtifactId(),
      }
    if (!quiet) setStatus("Saving locally…")
    persistence = persistence.then(async () => {
      try {
        await writeStoredWorkbook(key, record, session)
        if (
          !quiet &&
          scope() === key &&
          revision() === currentRevision &&
          status() === "Saving locally…"
        )
          setStatus("Saved locally")
      } catch (cause) {
        if (scope() === key) {
          setStatus("Not saved")
          setError(
            cause instanceof WorkbookDeletedError
              ? "This spreadsheet was deleted. Download the workbook to keep your changes."
              : "Browser storage is unavailable. Download the workbook to keep your changes."
          )
        }
      }
    })
  }
  const changed = () => {
    setDirty(true)
    setRevision(revision() + 1)
    setApplied(false)
    flush()
    persist()
  }
  const snapshot = () => structuredClone(book().model)
  // What went wrong with one edit is over once a later one works. Failures to
  // save, and conflicts, stay until they are dealt with.
  let editError = ""
  const failEdit = (message: string) => {
    editError = message
    setError(message)
  }
  const clearEditError = () => {
    if (editError && error() === editError) setError("")
    editError = ""
  }
  const mutate = (action: () => void): boolean => {
    if (
      loading() ||
      !hydrated() ||
      !graph().ready ||
      !graph().canWrite ||
      props.canSave === false ||
      !!recoveryWarning()
    )
      return false
    const before = snapshot()
    try {
      action()
      setUndoStack([...undoStack().slice(-19), before])
      setRedoStack([])
      clearEditError()
      changed()
      return true
    } catch (cause) {
      book().model = before
      setTakenBack(takenBack() + 1)
      failEdit(
        cause instanceof Error ? cause.message : "Could not edit this workbook."
      )
      // The next edit may follow at once, and must not land on the old sheets.
      flush()
      return false
    }
  }
  const commit = () => {
    if (!editing()) return
    const typed = draft()
    setEditing(false)
    const literal = typed.startsWith("'")
    let next = parseCellInput(typed)
    // As in Excel, 60 typed over a percentage is 60%, and 0.6 is too.
    if (
      typeof next === "number" &&
      Math.abs(next) >= 1 &&
      selectedCell().dataValidation?.type !== "list" &&
      isPercentCell(selectedCell())
    )
      next = `${next}%`
    const wantsFormula =
      !literal && typeof next === "string" && next.startsWith("=")
    if (
      typeof selectedCell().value === "number" &&
      typed === cellEditText(selectedCell())
    )
      return
    if (
      next === cellInput(selectedCell()) &&
      // Retyping an amount that an older file holds as text makes it count.
      (literal || typeof next !== "string" || !parseFormattedNumber(next)) &&
      wantsFormula === (selectedCell().type === ExcelJS.ValueType.Formula)
    )
      return
    const rule = selectedCell().dataValidation
    if (
      rule?.type === "list" &&
      typeof rule.formulae?.[0] === "string" &&
      rule.formulae[0].startsWith('"') &&
      next !== null &&
      !rule.formulae[0]
        .slice(1, -1)
        .split(",")
        .some((option) => option.toLowerCase() === String(next).toLowerCase())
    ) {
      failEdit(rule.error || "Choose one of this cell's dropdown values.")
      return
    }
    mutate(() =>
      applyEdits(book(), [
        {
          sheet: currentSheet().name,
          address: address(),
          value: next,
          literal,
        },
      ])
    )
  }
  /**
   * Escape in the formula bar drops the edit and goes back to the cell. The
   * file viewer closes the workbook on an unclaimed Escape, so that takes a
   * second press.
   */
  const cancelEdit = (event: KeyboardEvent) => {
    const wasEditing = editing()
    setEditing(false)
    setRowStart(Math.floor((selected().row - 1) / 100) * 100 + 1)
    // Leaving the formula bar commits, so the edit has to be gone first.
    flush()
    const cell = document.querySelector<HTMLElement>(
      ".workbook-grid .is-selected"
    )
    cell?.focus()
    if (wasEditing || (cell && document.activeElement === cell))
      event.preventDefault()
  }
  const select = (row: number, column: number, extend = false) => {
    commit()
    setRangeEnd({ row, column })
    if (extend) return
    setSelected({ row, column })
  }
  /**
   * Move the selection by a step and put focus on the cell it lands on. When
   * extending, the far end moves and focus stays on the first cell, unless that
   * cell is on another page of rows.
   */
  const moveSelection = (
    from: { row: number; column: number },
    rows: number,
    columnsAcross: number,
    extend = false
  ) => {
    const row = Math.max(1, Math.min(5000, from.row + rows))
    const column = Math.max(1, Math.min(100, from.column + columnsAcross))
    select(row, column, extend)
    if (row < rowStart() || row >= rowStart() + 100)
      setRowStart(Math.floor((row - 1) / 100) * 100 + 1)
    queueMicrotask(() => {
      const first = document.querySelector<HTMLElement>(
        ".workbook-grid .is-selected"
      )
      if (!extend) {
        first?.focus()
        return
      }
      const end = document.querySelector<HTMLElement>(
        ".workbook-grid .is-range-end"
      )
      ;(first ?? end)?.focus({ preventScroll: true })
      end?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
    })
  }
  const jumpToRange = (text: string) => {
    const next = parseRangeAddress(text)
    if (!next) {
      failEdit("Enter a cell or range from A1 to CV5000, for example B2:D6.")
      return
    }
    clearEditError()
    select(next.top, next.left)
    setRangeEnd({ row: next.bottom, column: next.right })
    setRowStart(Math.floor((next.top - 1) / 100) * 100 + 1)
    setNameBox("")
    queueMicrotask(() =>
      document
        .querySelector<HTMLElement>(".workbook-grid .is-selected")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" })
    )
  }
  const selectionStats = createMemo(() => {
    revision()
    const r = range(),
      numbers: number[] = []
    let count = 0
    for (let row = r.top; row <= r.bottom; row++)
      for (let col = r.left; col <= r.right; col++) {
        const cell = currentSheet().findCell(row, col)
        if (!cell || cell.value === null) continue
        count++
        const result =
          cell.type === ExcelJS.ValueType.Formula
            ? calculated().get(`${currentSheet().name}!${cell.address}`)
            : cell.value
        if (typeof result === "number" && Number.isFinite(result))
          numbers.push(result)
      }
    const sum = numbers.reduce((a, b) => a + b, 0)
    return {
      count,
      numbers: numbers.length,
      sum,
      average: numbers.length ? sum / numbers.length : 0,
    }
  })
  const openFind = (trigger: HTMLElement) => {
    if (findOpen()) {
      findInput()?.focus()
      return
    }
    setFindReturnFocus(trigger)
    setFindOpen(true)
  }
  const closeFind = () => {
    const previous = findReturnFocus()
    const target =
      previous?.isConnected && !previous.closest(".workbook-grid")
        ? previous
        : findInput()
            ?.closest(".workbook-preview")
            ?.querySelector<HTMLButtonElement>(".workbook-grid .is-selected")
    setFindReturnFocus(undefined)
    setFindInput(undefined)
    setFindOpen(false)
    target?.focus()
  }
  const findNext = () => {
    commit()
    const term = findText().trim().toLowerCase()
    if (!term) return
    const matches: Array<{ row: number; column: number }> = []
    currentSheet().eachRow((row) =>
      row.eachCell((cell) => {
        if (
          safeCellText(cell).toLowerCase().includes(term) ||
          value(Number(cell.row), Number(cell.col))
            .toLowerCase()
            .includes(term) ||
          String(cellInput(cell) ?? "")
            .toLowerCase()
            .includes(term)
        )
          matches.push({ row: Number(cell.row), column: Number(cell.col) })
      })
    )
    const current = selected(),
      next =
        matches.find(
          (c) =>
            c.row > current.row ||
            (c.row === current.row && c.column > current.column)
        ) ?? matches[0]
    if (!next) {
      failEdit("No matching cells in this sheet.")
      return
    }
    jumpToRange(`${columnName(next.column)}${next.row}`)
  }
  const addSheet = () => {
    commit()
    mutate(() => {
      let index = book().worksheets.length + 1
      while (sheetNameTaken(book(), `Sheet${index}`)) index++
      const sheet = book().addWorksheet(`Sheet${index}`)
      setSheetName(sheet.name)
      setSelected({ row: 1, column: 1 })
      setRangeEnd({ row: 1, column: 1 })
      setRowStart(1)
      setFilterText("")
    })
  }
  const renameCurrentSheet = () => {
    const title = sheetTitle().trim()
    if (!title) return
    commit()
    const sheet = currentSheet()
    if (
      title !== sheet.name &&
      !mutate(() => renameSheet(book(), sheet, title))
    )
      return
    setSheetName(sheet.name)
    setSheetTitle("")
  }
  const chooseSheet = (sheet: string) => {
    commit()
    setSheetName(sheet)
    const chosen = book().getWorksheet(sheet)
    setFreezeFirstRow(!!chosen && firstRowFrozen(chosen))
    setSelected({ row: 1, column: 1 })
    setRangeEnd({ row: 1, column: 1 })
    setFilterText("")
    setRowStart(1)
  }
  /** Undo and redo: take the other model, and stay on the same sheet if it is there. */
  const takeModel = (model: ExcelJS.Workbook["model"]) => {
    const { id } = currentSheet()
    book().model = structuredClone(model)
    const sheet =
      book().getWorksheet(id) ??
      book().worksheets.find((candidate) => candidate.state === "visible") ??
      book().worksheets[0]
    setSheetName(sheet.name)
    setFreezeFirstRow(firstRowFrozen(sheet))
    changed()
    setEditing(false)
  }
  const undo = () => {
    if (loading() || !hydrated() || !canWrite()) return
    const previous = undoStack().at(-1)
    if (!previous) return
    setRedoStack([...redoStack(), snapshot()])
    setUndoStack(undoStack().slice(0, -1))
    takeModel(previous)
  }
  const redo = () => {
    if (loading() || !hydrated() || !canWrite()) return
    const next = redoStack().at(-1)
    if (!next) return
    setUndoStack([...undoStack(), snapshot()])
    setRedoStack(redoStack().slice(0, -1))
    takeModel(next)
  }
  /** Show another hundred rows, from the first of them. */
  const showRows = (start: number) => {
    setRowStart(Math.max(1, start))
    document.querySelector(".workbook-scroll")?.scrollTo?.({ top: 0 })
  }
  const replace = async (workbook: ExcelJS.Workbook, filename: string) => {
    if (replacementPending) return
    const startedScope = scope()
    // Read-only Library files may start a local copy. A pending replacement
    // must not outlive write access that was available when it was requested.
    const writableAtStart = canWrite()
    const startedRevision = revision()
    const startedRestore = restoreVersion
    replacementPending = true
    try {
      if (
        hydrated() &&
        dirty() &&
        !(await requestConfirmation({
          drawerPriority: true,
          title: "Start a new workbook?",
          content:
            "Starting over discards your unsaved changes in this workbook.",
          confirmLabel: "Discard changes",
          cancelLabel: "Keep editing",
          variant: "destructive",
        }))
      )
        return
      if (
        disposed ||
        (writableAtStart && !canWrite()) ||
        scope() !== startedScope ||
        revision() !== startedRevision ||
        restoreVersion !== startedRestore
      )
        return
      {
        stop()
        clearInstructions()
        setAssistant(false)
        restoreVersion++
        setIsCopy(true)
        setCopyArtifactId(undefined)
        setBaseRevision(undefined)
        setSaveConflict(false)
        setLocalRecoveryNotice(false)
        adoptedDraftScope = scope()
        hydratedScope = scope()
        setHydrated(true)
        setBook(workbook)
        setName(filename)
        setSheetName(
          workbook.worksheets.find((sheet) => sheet.state === "visible")
            ?.name ?? workbook.worksheets[0].name
        )
        setSelected({ row: 1, column: 1 })
        setRangeEnd({ row: 1, column: 1 })
        setFilterText("")
        setRowStart(1)
        setUndoStack([])
        setRedoStack([])
        setProposal(null)
        setMessages([])
        setError("")
        setEditing(false)
        changed()
      }
    } catch {
      if (!disposed && scope() === startedScope)
        setError("Could not replace this workbook. Try again.")
    } finally {
      replacementPending = false
    }
  }
  const importFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError(
        "Choose an .xlsx file. Older .xls and macro workbooks are not supported."
      )
      return
    }
    commit()
    stop()
    const key = scope()
    setLoading(true)
    setError("")
    try {
      const workbook = await readWorkbook(await file.arrayBuffer())
      if (key === scope()) await replace(workbook, file.name)
    } catch (cause) {
      setError(
        cause instanceof WorkbookError
          ? cause.message
          : t(
              msg(
                "Couldn't open this file. Make sure it's an Excel workbook (.xlsx) and try again."
              )
            )
      )
    } finally {
      setLoading(false)
    }
  }
  const download = async () => {
    commit()
    setError("")
    try {
      const copy = newWorkbook()
      copy.model = snapshot()
      const bytes = await writeWorkbook(copy)
      downloadBlob(
        new Blob([bytes], {
          type: XLSX_CONTENT_TYPE,
        }),
        name().replace(/\.xlsx$/i, "") + ".xlsx"
      )
    } catch (cause) {
      console.error("Workbook download failure", cause)
      setError(
        cause instanceof WorkbookError
          ? cause.message
          : t(msg("Couldn't download the spreadsheet. Try again."))
      )
    }
  }
  const saveFailure = (cause: unknown): string => {
    if (cause instanceof WorkbookError) return cause.message
    if (isConnectionError(cause))
      return t(
        msg(
          "Couldn't save the spreadsheet to your Library. Check your connection and try again."
        )
      )
    return `${t(msg("Couldn't save the spreadsheet to your Library."))} ${toUserFacingError(cause, t).message}`
  }
  const saveToLibrary = async () => {
    commit()
    const principal = user(),
      target = graph(),
      key = scope()
    if (
      !principal ||
      !target.ready ||
      !target.canWrite ||
      cloudSaving() ||
      loading() ||
      !hydrated() ||
      props.canSave === false ||
      !!recoveryWarning()
    )
      return
    const artifactId = isCopy() ? copyArtifactId() : props.artifactId,
      capturedBaseRevision = baseRevision(),
      agentId = props.artifactAgentId ?? "main",
      capturedRevision = revision()
    if (artifactId && (saveConflict() || capturedBaseRevision === undefined)) {
      setError(conflictMessage)
      return
    }
    setCloudSaving(true)
    setError("")
    try {
      const copy = newWorkbook()
      copy.model = snapshot()
      const context = workbookLibrarySnapshot(copy)
      const capturedName = name()
      const bytes = new Uint8Array(await writeWorkbook(copy))
      if (key !== scope())
        throw new WorkbookError(
          "The account or memory changed. Save again in the current memory."
        )
      const filename = capturedName.replace(/\.xlsx$/i, "") + ".xlsx"
      const uploaded = await uploadFile(
        new File([bytes], filename, {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        "workbooks",
        { user: principal }
      )
      if (uploaded instanceof Error) throw uploaded
      if (key !== scope())
        throw new WorkbookError(
          "The account or memory changed before the Library entry could be saved."
        )
      if (!canWrite())
        throw new WorkbookError(
          "Your write access changed before the Library entry could be saved. Your workbook is still available locally."
        )
      const content = `# ${filename}\n\n[workbook-source]: ${uploaded.fileURL}\n\nExcel workbook. Download: ${uploaded.fileURL}\n\n\`\`\`json\n${context}\n\`\`\``
      if (artifactId && capturedBaseRevision !== undefined) {
        acknowledgedSource = uploaded.fileURL
        acknowledgedScope = key
        const saved = await updateArtifact.mutate({
          agentId,
          artifactId,
          baseRevision: capturedBaseRevision,
          content,
          title: filename,
          kg: target.kgID,
          silent: true,
        })
        if (key === scope()) {
          setBaseRevision(saved.revision)
          setSaveConflict(false)
        }
      } else {
        const created = await createArtifact.mutate({
          agentId,
          kg: target.kgID,
          title: filename,
          suppressErrorToast: true,
          path: `workbooks/${crypto.randomUUID()}.md`,
          artifactType: "markdown",
          fileType: "md",
          contentType: "text/markdown",
          content,
          metadata: {
            workbookFormat: "xlsx",
            workbookFileURL: uploaded.fileURL,
            workbookFilename: filename,
            workbookFileID: uploaded.fileID,
          },
        })
        if (key === scope()) {
          setIsCopy(true)
          setCopyArtifactId(created.id)
          setBaseRevision(created.revision)
          setSaveConflict(false)
        }
      }
      if (key === scope()) {
        setDirty(capturedRevision !== revision())
        setLocalRecoveryNotice(false)
        flush()
        persist(true)
        setStatus(
          `${artifactId ? "Saved to Library" : "Copy saved to Library"}${capturedRevision === revision() ? "" : " · newer edits saved locally"}`
        )
      }
    } catch (cause) {
      console.error("Workbook save failure", cause)
      if (key !== scope()) return
      if (artifactId && hasErrorStatus(cause, 409)) {
        setSaveConflict(true)
        setError(conflictMessage)
      } else setError(saveFailure(cause))
    } finally {
      setCloudSaving(false)
    }
  }
  const submit = async (instruction: string): Promise<boolean> => {
    commit()
    const principal = user()
    if (
      !principal ||
      asking() ||
      !graph().ready ||
      !graph().canWrite ||
      props.canSave === false ||
      !!recoveryWarning()
    )
      return false
    setError("")
    setProposal(null)
    setApplied(false)
    const capturedRevision = revision(),
      key = scope(),
      requestVersion = ++version
    controller = new AbortController()
    const tooLarge = () =>
      t(
        msg(
          "This workbook is too large for one AI request. Use a smaller workbook."
        )
      )
    try {
      const context = readable(
        () => workbookContext(book()),
        (cause) =>
          cause instanceof WorkbookTooLargeError
            ? tooLarge()
            : t(msg("Couldn't edit the workbook"))
      )
      setAsking(true)
      // Written along with the start of the request, the above would only show at its end.
      flush()
      const text = await ai.mutate({
        instruction,
        context,
        user: principal,
        signal: controller.signal,
      })
      if (requestVersion !== version || key !== scope()) return false
      if (revision() !== capturedRevision)
        throw new WorkbookAssistantError(
          t(
            msg(
              "The workbook changed while Ditto was working. Ask again using the current cells."
            )
          )
        )
      const response = readable(
        () => parseWorkbookResponse(text, book()),
        (cause) =>
          documentAssistantValidationMessage(
            new DocumentAssistantValidationError(
              cause instanceof SyntaxError
                ? "response_incomplete"
                : "response_invalid"
            ),
            t
          )
      )
      failed.discard(instruction)
      // Only now: until it has worked, the panel shows the instruction itself.
      setMessages([
        ...messages().slice(-8),
        { role: "user", content: instruction },
        { role: "assistant", content: response.message },
      ])
      if (response.type === "proposal") {
        setProposal(response)
        setProposalRevision(capturedRevision)
      }
      return true
    } catch (cause) {
      if (requestVersion === version && key === scope()) {
        failed.keep(instruction)
        setError(
          cause instanceof WorkbookAssistantError
            ? cause.message
            : cause instanceof DocumentAssistantValidationError
              ? cause.code === "document_too_large"
                ? tooLarge()
                : documentAssistantValidationMessage(cause, t)
              : notifyError(cause, t, {
                  operation: t(msg("Couldn't edit the workbook")),
                  where: "workbook-assistant",
                  // The other wording speaks of a document.
                  readOnly: getErrorCode(cause) === "prompt_unavailable",
                }).message
        )
      }
      return false
    } finally {
      if (requestVersion === version) {
        controller = undefined
        setAsking(false)
      }
    }
  }
  const reviewVariants = (): DocumentAssistantReviewVariant[] => {
    const candidate = proposal()
    if (!candidate || proposalRevision() !== revision()) return []
    const table = (after: boolean) =>
      `<table><tr><th>Sheet</th><th>Cell</th><th>Value / formula</th></tr>${candidate.edits.map((edit) => `<tr><td>${escapeHTML(edit.sheet)}</td><td>${escapeHTML(edit.address)}</td><td>${escapeHTML(after ? edit.value : cellInput(book().getWorksheet(edit.sheet)!.getCell(edit.address)))}</td></tr>`).join("")}</table>`
    return [
      {
        id: "workbook",
        title: candidate.title,
        summary: `${candidate.edits.length} cell changes. ${candidate.message}`,
        prepared: {
          id: "workbook",
          beforeHTML: table(false),
          afterHTML: table(true),
          beforeMarkdown: "",
          afterMarkdown: "",
          changes: candidate.edits.map((edit) => ({
            type: "replace_text" as const,
            before: String(
              cellInput(
                book().getWorksheet(edit.sheet)!.getCell(edit.address)
              ) ?? ""
            ),
            after: String(edit.value ?? ""),
          })),
          changedCharacters: 0,
          affectedBlockCount: candidate.edits.length,
          structuralChange: true,
        },
      },
    ]
  }
  const apply = () => {
    if (
      !graph().ready ||
      !graph().canWrite ||
      props.canSave === false ||
      !!recoveryWarning()
    ) {
      setError("Your write access changed. This proposal was not applied.")
      return
    }
    if (loading() || !hydrated()) {
      setError("Open a workbook before applying an edit.")
      return
    }
    if (proposalRevision() !== revision()) {
      setError(
        "The workbook changed after this proposal. Ask again before applying."
      )
      return
    }
    const candidate = proposal()
    if (!candidate) return
    if (!mutate(() => applyEdits(book(), candidate.edits))) return
    setProposal(null)
    setApplied(true)
    setEditing(false)
  }
  const formatRange = (action: (cell: ExcelJS.Cell) => void) => {
    commit()
    mutate(() => {
      const r = range()
      if (
        (
          currentSheet() as ExcelJS.Worksheet & {
            sheetProtection?: { sheet?: boolean }
          }
        ).sheetProtection?.sheet
      )
        throw new Error("This worksheet is protected.")
      for (let row = r.top; row <= r.bottom; row++)
        for (let column = r.left; column <= r.right; column++) {
          const cell = currentSheet().getCell(row, column)
          if (cell.isMerged)
            throw new Error("Unmerge cells before formatting a range.")
          action(cell)
        }
    })
  }
  const format = (property: "bold" | "italic") => {
    const enabled = !selectedCell().font?.[property]
    formatRange((cell) => {
      cell.font = { ...cell.font, [property]: enabled }
    })
  }
  const clearRange = () => {
    setEditing(false)
    mutate(() => {
      const r = range()
      const edits = []
      for (let row = r.top; row <= r.bottom; row++)
        for (let column = r.left; column <= r.right; column++)
          edits.push({
            sheet: sheetName(),
            address: `${columnName(column)}${row}`,
            value: null,
          })
      applyEdits(book(), edits)
    })
  }
  const pasteGrid = (text: string) => {
    if (!text) return
    commit()
    mutate(() => {
      const edits = parseClipboardGrid(
        text,
        sheetName(),
        selected().row,
        selected().column
      )
      applyEdits(book(), edits)
      const cells = edits.map((edit) => currentSheet().getCell(edit.address))
      setRangeEnd({
        row: Math.max(...cells.map((cell) => Number(cell.row))),
        column: Math.max(...cells.map((cell) => Number(cell.col))),
      })
    })
  }
  const sortRange = (descending: boolean) => {
    commit()
    mutate(() => sortCellRange(currentSheet(), range(), descending))
  }
  const restore = async () => {
    const requestVersion = ++restoreVersion
    const sourceRevision = props.artifactRevision
    setHydrated(false)
    setProposal(null)
    setMessages([])
    setAssistant(false)
    setUndoStack([])
    setRedoStack([])
    stop()
    if (!graph().ready) {
      setLoading(true)
      return
    }
    const key = scope()
    if (assistantScope && key !== assistantScope) clearInstructions()
    assistantScope = key
    setLoading(true)
    setRecoveryWarning(undefined)
    setLocalRecoveryNotice(false)
    try {
      await persistence
      const record = await readStoredWorkbook(key)
      // A saved copy belongs to the read source that created it, not merely
      // to this user's last open workbook. Never recover a copy target from
      // an unproven legacy record or a different attachment with the same name.
      const sameSource =
        record?.sourceIdentity === sourceIdentity() ||
        (!!props.artifactId && !record?.sourceIdentity && !record?.isCopy)
      // The old shared `new` slot can still contain the only local copy of
      // unsaved work. A genuinely new editor may recover its content, but its
      // unknown origin can never authorize updating a saved Library copy.
      const legacyLocal =
        !!record &&
        !record.sourceIdentity &&
        !props.artifactId &&
        !props.sourceId &&
        !props.initialURL &&
        !props.initialContent &&
        !props.initialFilename
      const matching = sameSource
        ? record
        : legacyLocal
          ? {
              ...record!,
              isCopy: true,
              copyArtifactId: undefined,
              baseRevision: undefined,
              dirty: true,
            }
          : undefined
      // Older records have no revision provenance: keep their edits, but never
      // attach them to the newest Library revision for a blind overwrite.
      const saved =
        matching &&
        !(
          !matching.isCopy &&
          matching.dirty === false &&
          matching.baseRevision !== sourceRevision
        )
          ? matching
          : undefined
      const conflict = !!(
        saved &&
        props.artifactId &&
        !saved.isCopy &&
        saved.baseRevision !== sourceRevision
      )
      if (scope() !== key || requestVersion !== restoreVersion) return
      const source = saved?.isCopy ? undefined : props.initialURL,
        sourceFilename = saved?.isCopy ? undefined : props.initialFilename
      const workbook = newWorkbook()
      const legacy =
        saved?.native ??
        (saved?.isCopy || source
          ? undefined
          : parseLegacyWorkbook(props.initialContent))
      if (saved?.model) workbook.model = saved.model
      else if (legacy) {
        const recovered = recoverLegacyWorkbook(legacy)
        setRecoveryWarning(legacyWorkbookRecoveryWarning(recovered))
        workbook.model = recovered.model
      } else if (source) {
        const loaded = await readWorkbook(
          await fetchWorkbookSource(
            source,
            user(),
            props.artifactId
              ? {
                  id: props.artifactId,
                  agentId: props.artifactAgentId ?? "main",
                  kg: graph().kgID,
                }
              : undefined
          )
        )
        if (key !== scope() || requestVersion !== restoreVersion) return
        workbook.model = loaded.model
      }
      hydratedScope = key
      setIsCopy(!!saved?.isCopy)
      setCopyArtifactId(saved?.copyArtifactId)
      setBaseRevision(saved ? saved.baseRevision : sourceRevision)
      const unsaved = !!saved && saved.dirty !== false
      setDirty(unsaved)
      setSaveConflict(conflict)
      setError(conflict ? conflictMessage : "")
      setHydrated(true)
      setLocalRecoveryNotice(legacyLocal)
      setBook(workbook)
      // The Library name wins over the one stored on this device, which can
      // predate a rename.
      setName(sourceFilename ?? saved?.name ?? "Untitled.xlsx")
      setSheetName(
        workbook.worksheets.find((sheet) => sheet.state === "visible")?.name ??
          "Sheet1"
      )
      const firstSheet = workbook.worksheets.find(
        (sheet) => sheet.state === "visible"
      )
      setFreezeFirstRow(
        firstSheet?.views?.[0]?.state === "frozen" &&
          !!(firstSheet.views[0] as ExcelJS.WorksheetViewFrozen).ySplit
      )
      setRevision(0)
      setUndoStack([])
      setRedoStack([])
      setProposal(null)
      setMessages([])
      setStatus(
        unsaved
          ? "Saved locally"
          : saved?.isCopy
            ? "Copy saved to Library"
            : props.artifactId
              ? "Saved to Library"
              : saved
                ? "Saved locally"
                : "Local workbook"
      )
      setEditing(false)
      flush()
    } catch (cause) {
      if (key !== scope() || requestVersion !== restoreVersion) return
      console.error(
        "Workbook open failure",
        cause instanceof Error ? cause.message : String(cause),
        cause instanceof Error ? String(cause.cause ?? "") : ""
      )
      setError(
        cause instanceof WorkbookError
          ? cause.message
          : isConnectionError(cause)
            ? t(
                msg(
                  "Couldn't open the spreadsheet. Check your connection, then close the file and open it again."
                )
              )
            : t(
                msg(
                  "Couldn't open the spreadsheet. Close the file and open it again."
                )
              )
      )
    } finally {
      if (key === scope() && requestVersion === restoreVersion)
        setLoading(false)
    }
  }
  onSettled(() => {
    void restore()
  })
  // Remember what the open revision holds, to tell a rename from an edit.
  createEffect(
    () =>
      props.artifactRevision === baseRevision()
        ? props.initialContent
        : undefined,
    (content) => {
      if (content !== undefined) baseContent = content
    }
  )
  createEffect(
    () =>
      JSON.stringify([
        scope(),
        graph().ready,
        props.initialFilename,
        props.initialURL,
        props.artifactRevision,
      ]),
    (_, previous) => {
      if (previous === undefined) return
      if (scope() === adoptedDraftScope && hydrated() && graph().ready) return
      // The save acknowledgement changes the source URL, not the open workbook.
      if (
        hydrated() &&
        scope() === acknowledgedScope &&
        props.initialURL === acknowledgedSource &&
        (cloudSaving() || props.artifactRevision === baseRevision())
      )
        return
      // A rename or move bumps the revision without touching the cells. Take
      // the new name and keep the open workbook, its undo history and edits.
      // Only the very next revision qualifies: a rename's response carries no
      // body, so a bigger jump could hide someone else's edit.
      if (
        hydrated() &&
        graph().ready &&
        scope() === hydratedScope &&
        props.artifactId &&
        !isCopy() &&
        !saveConflict() &&
        baseContent !== undefined &&
        props.initialContent === baseContent &&
        props.artifactRevision === (baseRevision() ?? NaN) + 1
      ) {
        setBaseRevision(props.artifactRevision)
        if (props.initialFilename) setName(props.initialFilename)
        flush()
        persist(true)
        return
      }
      if (hydrated() && scope() === hydratedScope && dirty()) {
        if (
          props.artifactId &&
          !isCopy() &&
          props.artifactRevision !== baseRevision()
        ) {
          setSaveConflict(true)
          setError(conflictMessage)
        }
        return
      }
      void restore()
    }
  )
  onCleanup(() => {
    stop()
    if (!loading() && hydrated() && dirty()) {
      const key = scope(),
        record = {
          sourceIdentity: sourceIdentity(),
          name: name(),
          model: structuredClone(book().model),
          baseRevision: baseRevision(),
          dirty: dirty(),
          isCopy: isCopy(),
          copyArtifactId: copyArtifactId(),
        }
      persistence = persistence
        .then(async () => {
          await writeStoredWorkbook(key, record, session)
        })
        .catch(() => {})
    }
  })
  const columns = createMemo(() => {
    revision()
    return Array.from(
      {
        length: Math.min(
          100,
          Math.max(
            12,
            currentSheet().columnCount + 2,
            selected().column + 2,
            rangeEnd().column
          )
        ),
      },
      (_, index) => index + 1
    )
  })
  const rows = createMemo(() =>
    Array.from(
      { length: Math.min(100, 5001 - rowStart()) },
      (_, index) => rowStart() + index
    )
  )
  return (
    <div
      class="file-preview is-fullscreen is-document workbook-preview"
      onPointerUp={() => {
        dragging = false
      }}
      onCopy={(event) => {
        if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest(".workbook-grid")
        )
          return
        event.preventDefault()
        commit()
        event.clipboardData?.setData(
          "text/plain",
          clipboardRange(currentSheet(), range())
        )
      }}
      onCut={(event) => {
        if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest(".workbook-grid")
        )
          return
        event.preventDefault()
        if (!canWrite()) return
        commit()
        event.clipboardData?.setData(
          "text/plain",
          clipboardRange(currentSheet(), range())
        )
        clearRange()
      }}
      onPaste={(event) => {
        if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest(".workbook-grid")
        )
          return
        event.preventDefault()
        const text = event.clipboardData?.getData("text/plain") ?? ""
        if (text) pasteGrid(text)
      }}
      onKeyDown={(event) => {
        const target = event.target
        if (
          !(target instanceof HTMLElement) ||
          !event.currentTarget.contains(target)
        )
          return

        const key = event.key.toLowerCase()
        if (
          key === "s" &&
          event.metaKey !== event.ctrlKey &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !event.altKey &&
          !event.shiftKey
        ) {
          event.preventDefault()
          if (!event.repeat) void saveToLibrary()
          return
        }
        if (
          key === "f" &&
          event.metaKey !== event.ctrlKey &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !event.altKey &&
          !event.shiftKey
        ) {
          event.preventDefault()
          openFind(target)
          return
        }

        if (!target.closest(".workbook-grid")) return
        if ((event.ctrlKey || event.metaKey) && (key === "d" || key === "r")) {
          event.preventDefault()
          commit()
          mutate(() =>
            fillCellRange(
              currentSheet(),
              range(),
              key === "d" ? "down" : "right"
            )
          )
          return
        }
        if ((event.ctrlKey || event.metaKey) && key === "z") {
          event.preventDefault()
          if (event.shiftKey) redo()
          else undo()
        }
      }}
    >
      <input
        ref={(element) => {
          fileInput = element
        }}
        class="workbook-file-input"
        type="file"
        accept=".xlsx"
        aria-label="Open Excel workbook"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void importFile(file)
          event.currentTarget.value = ""
        }}
      />
      <header class="preview-bar">
        <button
          class="preview-back"
          aria-label="Back to document"
          onClick={() => {
            commit()
            props.onBack()
          }}
        >
          <ArrowLeft size={20} />
        </button>
        <div class="preview-identity">
          <Show
            when={props.fileTitle && (!isCopy() || props.renamingFile)}
            fallback={<span class="preview-title">{name()}</span>}
          >
            {props.fileTitle!()}
          </Show>
        </div>
        <div class="preview-actions">
          <span class="preview-status">{status()}</span>
          <button
            class="preview-action"
            aria-label="Open .xlsx workbook"
            title="Open .xlsx workbook"
            disabled={loading()}
            onClick={() => fileInput?.click()}
          >
            <FolderOpen size={18} />
          </button>
          <button
            class="preview-action"
            aria-label="Edit with Ditto"
            title="Edit with Ditto"
            disabled={
              loading() ||
              !graph().ready ||
              !graph().canWrite ||
              props.canSave === false ||
              !!recoveryWarning()
            }
            onClick={() => {
              commit()
              setAssistant(true)
            }}
          >
            <WandSparkles size={18} />
          </button>
          <button
            class="preview-action"
            aria-label="Download Excel workbook"
            title="Download Excel workbook"
            disabled={loading()}
            onClick={() => void download()}
          >
            <Download size={18} />
          </button>
          <button
            class="preview-action"
            aria-label={
              props.artifactId
                ? "Save workbook to Library"
                : "Save workbook copy to Library"
            }
            title={
              props.artifactId ? "Save to Library" : "Save copy to Library"
            }
            disabled={
              loading() ||
              cloudSaving() ||
              !hydrated() ||
              saveConflict() ||
              props.canSave === false ||
              !!recoveryWarning() ||
              createArtifact.isPending ||
              !graph().ready ||
              !graph().canWrite
            }
            onClick={() => void saveToLibrary()}
          >
            <CloudUpload size={18} />
          </button>
          <button
            class="preview-action"
            aria-label="Workbook sheets"
            aria-expanded={outline() ? "true" : "false"}
            onClick={() => setOutline(!outline())}
          >
            <PanelRight size={18} />
          </button>
          {props.fileActions?.()}
        </div>
      </header>
      {props.fileMenu?.()}
      <div
        class="doc-toolbar workbook-toolbar"
        role="toolbar"
        aria-label="Spreadsheet tools"
      >
        <nav class="workbook-tool-tabs" aria-label="Spreadsheet tool groups">
          <For each={["format", "data", "view"]}>
            {(tab) => (
              <button
                aria-pressed={toolTab() === tab ? "true" : "false"}
                onClick={() => setToolTab(tab)}
              >
                {tab === "format" ? "Format" : tab === "data" ? "Data" : "View"}
              </button>
            )}
          </For>
        </nav>
        <div class="doc-group">
          <button
            class="doc-tool"
            aria-label="Undo workbook changes"
            disabled={
              !undoStack().length || !canWrite() || !hydrated() || loading()
            }
            onClick={undo}
          >
            <Undo2 size={18} />
          </button>
          <button
            class="doc-tool"
            aria-label="Redo workbook changes"
            disabled={
              !redoStack().length || !canWrite() || !hydrated() || loading()
            }
            onClick={redo}
          >
            <Redo2 size={18} />
          </button>
        </div>
        <Show when={toolTab() === "format"}>
          <div class="doc-group">
            <button
              class="doc-tool"
              aria-label="Bold selected cell"
              aria-pressed={
                (revision(), !!selectedCell().font?.bold) ? "true" : "false"
              }
              onClick={() => format("bold")}
            >
              <Bold size={18} />
            </button>
            <button
              class="doc-tool"
              aria-label="Italic selected cell"
              aria-pressed={
                (revision(), !!selectedCell().font?.italic) ? "true" : "false"
              }
              onClick={() => format("italic")}
            >
              <Italic size={18} />
            </button>
          </div>
          <div class="doc-group workbook-extra-tools">
            <select
              aria-label="Number format"
              onChange={(event) =>
                formatRange((cell) => {
                  cell.numFmt = event.currentTarget.value
                })
              }
            >
              <option value="General">Automatic</option>
              <option value="0.00">Number</option>
              <option value="$#,##0.00">Currency</option>
              <option value="0.00%">Percent</option>
            </select>
            <select
              aria-label="Cell alignment"
              onChange={(event) => {
                const horizontal = event.currentTarget.value as
                  | "left"
                  | "center"
                  | "right"
                formatRange((cell) => {
                  cell.alignment = { ...cell.alignment, horizontal }
                })
              }}
            >
              <option value="left">Align left</option>
              <option value="center">Center</option>
              <option value="right">Align right</option>
            </select>
            <button
              class="doc-menu-trigger"
              onClick={() => {
                const wrapText = !selectedCell().alignment?.wrapText
                formatRange((cell) => {
                  cell.alignment = { ...cell.alignment, wrapText }
                })
              }}
            >
              Wrap
            </button>
            <label title="Cell fill color">
              Fill
              <input
                type="color"
                aria-label="Cell fill color"
                value="#ffffff"
                onInput={(event) => {
                  const argb = `FF${event.currentTarget.value.slice(1).toUpperCase()}`
                  formatRange((cell) => {
                    cell.fill = {
                      type: "pattern",
                      pattern: "solid",
                      fgColor: { argb },
                    }
                  })
                }}
              />
            </label>
            <label title="Cell text color">
              Text
              <input
                type="color"
                aria-label="Cell text color"
                value="#202124"
                onInput={(event) => {
                  const argb = `FF${event.currentTarget.value.slice(1).toUpperCase()}`
                  formatRange((cell) => {
                    cell.font = { ...cell.font, color: { argb } }
                  })
                }}
              />
            </label>
            <button
              class="doc-tool"
              aria-label="Underline selected cells"
              aria-pressed={
                (revision(), !!selectedCell().font?.underline)
                  ? "true"
                  : "false"
              }
              onClick={() => {
                const underline = !selectedCell().font?.underline
                formatRange((cell) => {
                  cell.font = { ...cell.font, underline }
                })
              }}
            >
              <Underline size={18} />
            </button>
            <select
              aria-label="Cell font"
              value={(revision(), cellFontName(selectedCell().font))}
              onChange={(event) => {
                const name = event.currentTarget.value
                formatRange((cell) => {
                  cell.font = { ...cell.font, name, scheme: undefined }
                })
              }}
            >
              <For
                each={[
                  "Arial",
                  "Calibri",
                  "Georgia",
                  "Times New Roman",
                  "Courier New",
                ]}
              >
                {(font) => <option>{font}</option>}
              </For>
            </select>
            <select
              aria-label="Font size"
              value={(revision(), selectedCell().font?.size ?? 11)}
              onChange={(event) => {
                const size = Number(event.currentTarget.value)
                formatRange((cell) => {
                  cell.font = { ...cell.font, size }
                })
              }}
            >
              <For each={[8, 9, 10, 11, 12, 14, 16, 18, 24, 32]}>
                {(size) => <option value={size}>{size}</option>}
              </For>
            </select>
          </div>
        </Show>
        <Show when={toolTab() === "data"}>
          <div class="doc-group workbook-extra-tools">
            <select
              aria-label="Insert or delete rows and columns"
              value=""
              onChange={(event) => {
                const action = event.currentTarget.value
                if (!action) return
                commit()
                mutate(() =>
                  editDimensions(
                    book(),
                    sheetName(),
                    action.includes("row") ? "row" : "column",
                    action.includes("row") ? selected().row : selected().column,
                    action.startsWith("delete")
                  )
                )
                event.currentTarget.value = ""
              }}
            >
              <option value="">Rows &amp; columns</option>
              <option value="insert-row">Insert row above</option>
              <option value="delete-row">Delete row</option>
              <option value="insert-column">Insert column left</option>
              <option value="delete-column">Delete column</option>
            </select>

            <button class="doc-menu-trigger" onClick={() => sortRange(false)}>
              Sort A–Z
            </button>
            <button class="doc-menu-trigger" onClick={() => sortRange(true)}>
              Sort Z–A
            </button>
            <button
              class="doc-menu-trigger"
              onClick={() => {
                commit()
                mutate(() => fillCellRange(currentSheet(), range(), "down"))
              }}
            >
              Fill down
            </button>
            <button
              class="doc-menu-trigger"
              onClick={() => {
                commit()
                mutate(() => fillCellRange(currentSheet(), range(), "right"))
              }}
            >
              Fill right
            </button>
            <button
              class="doc-menu-trigger"
              onClick={() => {
                commit()
                mutate(() => {
                  const summary = summarizeRange(
                    book(),
                    currentSheet(),
                    range(),
                    calculated()
                  )
                  setSheetName(summary.name)
                  setSelected({ row: 1, column: 1 })
                  setRangeEnd({ row: 1, column: 1 })
                  setRowStart(1)
                  setFreezeFirstRow(true)
                  setFilterText("")
                })
              }}
            >
              Summarize selection
            </button>
            <button class="doc-menu-trigger" onClick={clearRange}>
              Clear cells
            </button>
            <label>
              Dropdown values
              <input
                aria-label="Dropdown values"
                placeholder="Yes, No"
                value={validationList()}
                onInput={(event) =>
                  setValidationList(event.currentTarget.value)
                }
              />
            </label>
            <button
              class="doc-menu-trigger"
              disabled={!validationList().trim()}
              onClick={() => {
                const options = validationList()
                  .split(",")
                  .map((value) => value.trim())
                  .filter(Boolean)
                if (
                  options.join(",").length > 250 ||
                  options.some((option) => option.includes('"'))
                ) {
                  failEdit(
                    "Use a dropdown list under 250 characters without quotes."
                  )
                  return
                }
                formatRange((cell) => {
                  cell.dataValidation = {
                    type: "list",
                    allowBlank: true,
                    formulae: ['"' + options.join(",") + '"'],
                    showErrorMessage: true,
                    error: "Choose a value from the dropdown.",
                  }
                })
              }}
            >
              Apply dropdown
            </button>
            <button
              class="doc-menu-trigger"
              onClick={() =>
                formatRange((cell) => {
                  delete (
                    currentSheet() as ExcelJS.Worksheet & {
                      dataValidations: {
                        model: Record<string, ExcelJS.DataValidation>
                      }
                    }
                  ).dataValidations.model[cell.address]
                })
              }
            >
              Remove validation
            </button>
          </div>
        </Show>
        <Show when={toolTab() === "view"}>
          <div class="doc-group workbook-extra-tools">
            <button
              class="doc-menu-trigger"
              aria-pressed={freezeFirstRow() ? "true" : "false"}
              onClick={() => {
                const frozen = !freezeFirstRow()
                setFreezeFirstRow(frozen)
                mutate(() => {
                  currentSheet().views = frozen
                    ? [{ state: "frozen", ySplit: 1, xSplit: 0 }]
                    : [{ state: "normal" }]
                })
              }}
            >
              Freeze first row
            </button>
            <button
              class="doc-menu-trigger"
              aria-expanded={findOpen() ? "true" : "false"}
              onClick={(event) => {
                if (findOpen()) closeFind()
                else openFind(event.currentTarget)
              }}
            >
              <Search size={16} />
              Find
            </button>
            <button
              class="doc-menu-trigger"
              onClick={() => {
                commit()
                void replace(newWorkbook(), "Untitled.xlsx")
              }}
            >
              <Plus size={16} />
              New workbook
            </button>
          </div>
        </Show>
      </div>
      <Show when={findOpen()}>
        <form
          class="workbook-find"
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              event.defaultPrevented ||
              event.isComposing
            )
              return
            event.preventDefault()
            closeFind()
          }}
          onSubmit={(event) => {
            event.preventDefault()
            findNext()
          }}
        >
          <Search size={16} />
          <input
            ref={(element) => {
              setFindInput(element)
              queueMicrotask(() => {
                if (element.isConnected) element.focus()
              })
            }}
            aria-label="Find in sheet"
            placeholder="Find in this sheet"
            value={findText()}
            onInput={(event) => setFindText(event.currentTarget.value)}
          />
          <button type="submit">Find next</button>
          <button type="button" aria-label="Close find" onClick={closeFind}>
            <X size={16} />
          </button>
        </form>
      </Show>
      <Show when={toolTab() === "data"}>
        <div class="workbook-filter">
          <select
            aria-label="Filter column"
            value={filterColumn()}
            onChange={(event) =>
              setFilterColumn(Number(event.currentTarget.value))
            }
          >
            <For each={columns()}>
              {(column) => <option value={column}>{columnName(column)}</option>}
            </For>
          </select>
          <input
            aria-label="Filter rows"
            placeholder="Filter rows in column…"
            value={filterText()}
            onInput={(event) => setFilterText(event.currentTarget.value)}
          />
          <Show when={filterText()}>
            <button onClick={() => setFilterText("")}>Clear filter</button>
          </Show>
        </div>
      </Show>
      <Show when={recoveryWarning()}>
        <p class="workbook-notice" role="alert">
          {recoveryWarning()}
        </p>
      </Show>
      <Show when={localRecoveryNotice()}>
        <p class="workbook-notice" role="alert">
          <T>
            Recovered an older local workbook. Saving creates a new Library
            copy.
          </T>
        </p>
      </Show>
      <Show when={error() && !assistant()}>
        <div class="workbook-error" role="alert">
          {error()}
          <button onClick={() => setError("")} aria-label="Dismiss error">
            <X size={16} />
          </button>
        </div>
      </Show>
      <div class="workbook-formula">
        <input
          class="workbook-name-box"
          aria-label="Go to cell or range"
          placeholder={rangeLabel()}
          value={nameBox()}
          onInput={(event) => setNameBox(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              jumpToRange(nameBox())
            }
            // Claiming Escape keeps the file viewer from closing the workbook.
            if (event.key === "Escape" && !event.isComposing && nameBox()) {
              event.preventDefault()
              setNameBox("")
            }
          }}
        />
        <span aria-hidden="true">ƒx</span>
        <input
          aria-label="Selected cell value or formula"
          value={input()}
          disabled={loading()}
          onInput={(event) => {
            setDraft(event.currentTarget.value)
            setEditing(true)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            // Focus stays here, so a phone's keyboard stays open. The next
            // cell's value is selected, so that typing replaces it.
            if (event.key === "Enter" && !event.isComposing) {
              const field = event.currentTarget
              event.preventDefault()
              const row = Math.min(5000, selected().row + 1)
              select(row, selected().column)
              if (row >= rowStart() + 100)
                setRowStart(Math.floor((row - 1) / 100) * 100 + 1)
              // The field has to hold the next value before it is selected.
              flush()
              field.select()
            }
            // Tab saves and moves across, as Enter moves down. Shift+Tab with
            // nothing typed still leaves the field, so the keyboard has a way
            // back to the toolbar.
            if (
              event.key === "Tab" &&
              !event.isComposing &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey &&
              (!event.shiftKey || editing())
            ) {
              event.preventDefault()
              moveSelection(selected(), 0, event.shiftKey ? -1 : 1)
            }
            if (event.key === "Escape" && !event.isComposing) cancelEdit(event)
          }}
        />
      </div>
      <Show
        when={
          (revision(),
          selectedCell().dataValidation?.type === "list" &&
            String(
              selectedCell().dataValidation?.formulae?.[0] ?? ""
            ).startsWith('"'))
        }
      >
        <div class="workbook-cell-options">
          <span>{address()}</span>
          <select
            aria-label="Cell dropdown value"
            value={dropdownValue()}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
              setEditing(true)
              commit()
            }}
          >
            <option value="">Choose a value</option>
            <For
              each={String(selectedCell().dataValidation.formulae?.[0])
                .slice(1, -1)
                .split(",")}
            >
              {(option) => <option>{option}</option>}
            </For>
          </select>
        </div>
      </Show>
      <div class="workbook-body">
        <Show
          when={!loading()}
          fallback={<div class="workbook-loading">Opening workbook…</div>}
        >
          <div
            class={[
              "workbook-scroll",
              {
                "has-frozen-row": freezeFirstRow() && rowStart() === 1,
              },
            ]}
          >
            <table class="workbook-grid" aria-label={`${sheetName()} sheet`}>
              <colgroup>
                <col style={{ width: "40px" }} />
                <For each={columns()}>
                  {(column) => (
                    <col
                      style={{
                        width: `${resizePreview()?.column === column ? resizePreview()!.pixels : (revision(), Math.max(64, (currentSheet().getColumn(column).width ?? 14) * 7))}px`,
                      }}
                    />
                  )}
                </For>
              </colgroup>
              <thead>
                <tr>
                  <th aria-label="Row numbers" />
                  <For each={columns()}>
                    {(column) => (
                      <th scope="col">
                        {columnName(column)}
                        <button
                          class="workbook-column-resize"
                          aria-label={`Resize column ${columnName(column)}`}
                          title="Drag to resize column. Use arrow keys to adjust."
                          onPointerDown={(event) => {
                            if (event.button !== 0) return
                            event.preventDefault()
                            resizeStart = {
                              column,
                              x: event.clientX,
                              pixels:
                                (currentSheet().getColumn(column).width ?? 14) *
                                7,
                            }
                            event.currentTarget.setPointerCapture(
                              event.pointerId
                            )
                          }}
                          onPointerMove={(event) => {
                            if (resizeStart?.column === column)
                              setResizePreview({
                                column,
                                pixels: Math.max(
                                  64,
                                  Math.min(
                                    600,
                                    resizeStart.pixels +
                                      event.clientX -
                                      resizeStart.x
                                  )
                                ),
                              })
                          }}
                          onPointerUp={() => {
                            if (resizeStart?.column !== column) return
                            const pixels =
                              resizePreview()?.pixels ?? resizeStart.pixels
                            resizeStart = undefined
                            setResizePreview(null)
                            mutate(() => {
                              currentSheet().getColumn(column).width =
                                pixels / 7
                            })
                          }}
                          onPointerCancel={() => {
                            resizeStart = undefined
                            setResizePreview(null)
                          }}
                          onKeyDown={(event) => {
                            if (
                              event.key !== "ArrowLeft" &&
                              event.key !== "ArrowRight"
                            )
                              return
                            event.preventDefault()
                            mutate(() => {
                              const c = currentSheet().getColumn(column)
                              c.width = Math.max(
                                64 / 7,
                                Math.min(
                                  600 / 7,
                                  (c.width ?? 14) +
                                    (event.key === "ArrowRight" ? 1 : -1)
                                )
                              )
                            })
                          }}
                        />
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(row) => (
                    <tr
                      hidden={
                        !!filterText() &&
                        !String(value(row, filterColumn()))
                          .toLowerCase()
                          .includes(filterText().toLowerCase())
                      }
                    >
                      <th scope="row">{row}</th>
                      <For each={columns()}>
                        {(column) => (
                          <td>
                            <button
                              aria-label={`${columnName(column)}${row}: ${value(row, column) || "empty"}`}
                              class={{
                                "is-in-range": inRange(row, column),
                                "is-selected":
                                  selected().row === row &&
                                  selected().column === column,
                                "is-range-end":
                                  rangeEnd().row === row &&
                                  rangeEnd().column === column,
                              }}
                              style={{
                                "background-color":
                                  (revision(),
                                  (
                                    currentSheet().findCell(row, column)
                                      ?.fill as ExcelJS.FillPattern | undefined
                                  )?.fgColor?.argb
                                    ? `#${(currentSheet().findCell(row, column)?.fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb?.slice(-6)}`
                                    : undefined),
                                color:
                                  (revision(),
                                  currentSheet().findCell(row, column)?.font
                                    ?.color?.argb
                                    ? `#${currentSheet().findCell(row, column)!.font.color!.argb!.slice(-6)}`
                                    : undefined),
                                "text-align":
                                  (revision(),
                                  currentSheet().findCell(row, column)
                                    ?.alignment?.horizontal === "right"
                                    ? "right"
                                    : currentSheet().findCell(row, column)
                                          ?.alignment?.horizontal === "center"
                                      ? "center"
                                      : "left"),
                                "white-space":
                                  (revision(),
                                  currentSheet().findCell(row, column)
                                    ?.alignment?.wrapText
                                    ? "normal"
                                    : "nowrap"),
                                "font-family":
                                  (revision(),
                                  cellFontStack(
                                    currentSheet().findCell(row, column)?.font
                                  )),
                                "font-size":
                                  (revision(),
                                  `${currentSheet().findCell(row, column)?.font?.size ?? 11}pt`),
                                "text-decoration":
                                  (revision(),
                                  currentSheet().findCell(row, column)?.font
                                    ?.underline
                                    ? "underline"
                                    : "none"),
                                "font-weight":
                                  (revision(),
                                  currentSheet().findCell(row, column)?.font
                                    ?.bold
                                    ? "700"
                                    : "400"),
                                "font-style":
                                  (revision(),
                                  currentSheet().findCell(row, column)?.font
                                    ?.italic
                                    ? "italic"
                                    : "normal"),
                              }}
                              tabindex={
                                selected().row === row &&
                                selected().column === column
                                  ? 0
                                  : -1
                              }
                              onClick={(event) =>
                                draggedRange
                                  ? (draggedRange = false)
                                  : select(row, column, event.shiftKey)
                              }
                              onPointerDown={(event) => {
                                if (
                                  event.pointerType !== "mouse" ||
                                  event.button !== 0
                                )
                                  return
                                select(row, column, event.shiftKey)
                                dragging = true
                                draggedRange = false
                              }}
                              onPointerEnter={() => {
                                if (dragging) {
                                  draggedRange = true
                                  setRangeEnd({ row, column })
                                }
                              }}
                              onDblClick={() =>
                                document
                                  .querySelector<HTMLInputElement>(
                                    ".workbook-formula input:not(.workbook-name-box)"
                                  )
                                  ?.focus()
                              }
                              onKeyDown={(event) => {
                                const delta: Record<string, [number, number]> =
                                  {
                                    ArrowDown: [1, 0],
                                    ArrowUp: [-1, 0],
                                    ArrowRight: [0, 1],
                                    ArrowLeft: [0, -1],
                                    Tab: [0, event.shiftKey ? -1 : 1],
                                  }
                                if (delta[event.key]) {
                                  event.preventDefault()
                                  const [r, c] = delta[event.key]
                                  const extend =
                                    event.key !== "Tab" && event.shiftKey
                                  moveSelection(
                                    extend ? rangeEnd() : { row, column },
                                    r,
                                    c,
                                    extend
                                  )
                                } else if (
                                  event.key === "Enter" ||
                                  event.key === "F2"
                                ) {
                                  event.preventDefault()
                                  document
                                    .querySelector<HTMLInputElement>(
                                      ".workbook-formula input:not(.workbook-name-box)"
                                    )
                                    ?.focus()
                                } else if (
                                  event.key.length === 1 &&
                                  !event.ctrlKey &&
                                  !event.metaKey &&
                                  !event.altKey
                                ) {
                                  event.preventDefault()
                                  select(row, column)
                                  setDraft(event.key)
                                  setEditing(true)
                                  document
                                    .querySelector<HTMLInputElement>(
                                      ".workbook-formula input:not(.workbook-name-box)"
                                    )
                                    ?.focus()
                                } else if (
                                  event.key === "Delete" ||
                                  event.key === "Backspace"
                                ) {
                                  event.preventDefault()
                                  clearRange()
                                }
                              }}
                            >
                              {value(row, column)}
                            </button>
                          </td>
                        )}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={outline()}>
          <aside class="workbook-sidebar">
            <div>
              <strong>Sheets</strong>
              <button
                class="preview-action"
                aria-label="Close sheets"
                onClick={() => setOutline(false)}
              >
                <X size={18} />
              </button>
            </div>
            <label class="workbook-sheet-name">
              Sheet name
              <input
                aria-label="New sheet name"
                value={sheetTitle()}
                onInput={(event) => setSheetTitle(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing) return
                  event.preventDefault()
                  renameCurrentSheet()
                }}
              />
            </label>
            <button
              disabled={!sheetTitle().trim()}
              onClick={renameCurrentSheet}
            >
              Rename current sheet
            </button>
            <For each={sheets()}>
              {(sheet) => (
                <button
                  aria-pressed={
                    (revision(), sheetName() === sheet.name) ? "true" : "false"
                  }
                  onClick={() => chooseSheet(sheet.name)}
                >
                  {(revision(), sheet.name)}
                </button>
              )}
            </For>
            <button class="workbook-add-sheet" onClick={addSheet}>
              <Plus size={16} /> Add sheet
            </button>
          </aside>
        </Show>
      </div>
      <footer class="workbook-tabs" aria-label="Workbook sheets">
        <button aria-label="Add sheet" onClick={addSheet}>
          <Plus size={16} />
        </button>
        <div class="workbook-sheet-tabs">
          <For each={sheets()}>
            {(sheet) => (
              <button
                aria-pressed={
                  (revision(), sheetName() === sheet.name) ? "true" : "false"
                }
                onClick={() => chooseSheet(sheet.name)}
              >
                {(revision(), sheet.name)}
              </button>
            )}
          </For>
        </div>
        <div class="workbook-row-navigation">
          <button
            aria-label="Previous rows"
            disabled={rowStart() === 1}
            onClick={() => showRows(rowStart() - 100)}
          >
            <ChevronLeft size={16} />
          </button>
          <span class="workbook-row-range">
            {rowStart()}–{rowStart() + 99}
          </span>
          <button
            aria-label="Next rows"
            disabled={rowStart() >= 4901}
            onClick={() => showRows(rowStart() + 100)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <output class="workbook-selection-stats" aria-label="Selection summary">
          <Show when={selectionStats().count > 1}>
            <span>Count {selectionStats().count}</span>
            <Show when={selectionStats().numbers}>
              <span>
                Sum{" "}
                {selectionStats().sum.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}
              </span>
              <span>
                Average{" "}
                {selectionStats().average.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}
              </span>
            </Show>
          </Show>
        </output>
      </footer>
      <Show when={assistant()}>
        {(_open) => {
          const file = assistantFile
          const forThisFile =
            (write: (value: string) => void) =>
            (value: string): void => {
              if (file === assistantFile) write(value)
            }
          return (
            <DocumentAssistantSheet
              title={name()}
              instruction={prompt()}
              onInstructionChange={forThisFile(setPrompt)}
              failedInstructions={failed.failedInstructions()}
              failedRequestLimitReached={failed.limitReached()}
              onDiscardFailedInstruction={failed.discard}
              onReturnInstruction={forThisFile((instruction) =>
                prompt().trim()
                  ? failed.keep(instruction.trim())
                  : setPrompt(instruction)
              )}
              selectionText=""
              imageHydrationToken={0}
              busy={asking()}
              error={error()}
              messages={messages()}
              variants={reviewVariants()}
              selectedVariantId="workbook"
              reviewError={
                proposal() && proposalRevision() !== revision()
                  ? "The workbook changed after this proposal. Ask again before applying."
                  : ""
              }
              reviewNotice="Ditto receives the visible sheets in this workbook. Changes are applied only after review."
              applied={applied()}
              canUndo={
                !!undoStack().length && canWrite() && hydrated() && !loading()
              }
              requestDisabled={
                !user() ||
                loading() ||
                !hydrated() ||
                !graph().ready ||
                !graph().canWrite ||
                props.canSave === false ||
                !!recoveryWarning()
              }
              onSelectVariant={() => {}}
              onSubmit={submit}
              onApply={apply}
              onDiscard={() => setProposal(null)}
              onUndo={undo}
              onStop={stop}
              onClose={() => {
                stop()
                setAssistant(false)
              }}
            />
          )
        }}
      </Show>
    </div>
  )
}
