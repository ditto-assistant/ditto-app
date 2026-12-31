import { IDBFactory } from "fake-indexeddb"
import { beforeEach, describe, expect, it } from "vitest"
import {
  forgetStoredWorkbook,
  openWorkbookSession,
  readStoredWorkbook,
  type StoredWorkbook,
  workbookSlot,
  writeStoredWorkbook,
} from "./workbookDrafts"

const slot = (file: { artifactId?: string; sourceId?: string }, kgID = "") =>
  workbookSlot({ uid: "user-a", kgID, ...file })
const save = (key: string, record: Partial<StoredWorkbook> = {}) =>
  writeStoredWorkbook(
    key,
    { name: "QA.xlsx", dirty: true, ...record },
    openWorkbookSession()
  )

describe("forgetStoredWorkbook", () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })

  it("removes only what belongs to the deleted file", async () => {
    const gone = slot({ artifactId: "sheet-1" })
    const upload = slot({ sourceId: JSON.stringify(["main", "sheet-1"]) })
    const others = [
      slot({ artifactId: "sheet-2" }),
      slot({ artifactId: "sheet-1" }, "app_team_owner"),
      slot({ sourceId: JSON.stringify(["main", "sheet-2"]) }),
      slot({}),
      workbookSlot({ uid: "user-b", kgID: "", artifactId: "sheet-1" }),
    ]
    for (const key of [gone, upload, ...others]) await save(key)

    await forgetStoredWorkbook("user-a", "", "sheet-1")

    expect(await readStoredWorkbook(gone)).toBeUndefined()
    expect(await readStoredWorkbook(upload)).toBeUndefined()
    for (const key of others)
      expect(await readStoredWorkbook(key)).toMatchObject({ dirty: true })
  })

  it("removes a saved copy, but keeps one with unsaved edits as a new file", async () => {
    const copy = { isCopy: true, copyArtifactId: "sheet-1", baseRevision: 4 }
    const saved = slot({})
    const edited = slot({ artifactId: "sheet-2" })
    await save(saved, { ...copy, dirty: false })
    await save(edited, copy)

    await forgetStoredWorkbook("user-a", "", "sheet-1")

    expect(await readStoredWorkbook(saved)).toBeUndefined()
    const kept = await readStoredWorkbook(edited)
    expect(kept).toMatchObject({ dirty: true, isCopy: true })
    expect(kept?.copyArtifactId).toBeUndefined()
    expect(kept?.baseRevision).toBeUndefined()
  })

  it("refuses a late write by an editor that was open during the delete", async () => {
    const key = slot({ artifactId: "sheet-1" })
    const session = openWorkbookSession()
    const record = { name: "QA.xlsx", dirty: true }
    const early = writeStoredWorkbook(key, record, session)
    const forgotten = forgetStoredWorkbook("user-a", "", "sheet-1")
    await Promise.all([early, forgotten])
    await writeStoredWorkbook(key, record, session)
    expect(await readStoredWorkbook(key)).toBeUndefined()

    // Restored from Trash and opened again, the file keeps its edits as before.
    await writeStoredWorkbook(key, record, openWorkbookSession())
    expect(await readStoredWorkbook(key)).toMatchObject({ dirty: true })
  })
})
