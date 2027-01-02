import { IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  forgetAccountWorkbooks,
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

  it("keeps the unsaved edits of a file that can come back from Trash", async () => {
    const edited = slot({ artifactId: "sheet-1" })
    const clean = slot({ sourceId: JSON.stringify(["main", "sheet-1"]) })
    await save(edited)
    await save(clean, { dirty: false })
    const session = openWorkbookSession()

    await forgetStoredWorkbook("user-a", "", "sheet-1", { keepUnsaved: true })

    expect(await readStoredWorkbook(clean)).toBeUndefined()
    expect(await readStoredWorkbook(edited)).toMatchObject({ dirty: true })
    // The closing editor still gets to write its last edits.
    await writeStoredWorkbook(edited, { name: "Last.xlsx" }, session)
    expect(await readStoredWorkbook(edited)).toMatchObject({
      name: "Last.xlsx",
    })
  })

  it("refuses a late write by an editor that was open during the delete", async () => {
    const key = slot({ artifactId: "sheet-1" })
    const record = { name: "QA.xlsx", dirty: true }
    const session = openWorkbookSession()
    await writeStoredWorkbook(key, record, session)

    // Another tab has its own copy of this module and shares only the storage.
    vi.resetModules()
    const otherTab = await import("./workbookDrafts")
    await otherTab.forgetStoredWorkbook("user-a", "", "sheet-1")

    await expect(writeStoredWorkbook(key, record, session)).rejects.toThrow(
      "This spreadsheet was deleted."
    )
    expect(await readStoredWorkbook(key)).toBeUndefined()

    // Restored from Trash and opened again, the file keeps its edits as before.
    await writeStoredWorkbook(key, record, openWorkbookSession())
    expect(await readStoredWorkbook(key)).toMatchObject({ dirty: true })
  })
})

describe("forgetAccountWorkbooks", () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })
  afterEach(() => vi.useRealTimers())

  const of = (uid: string, artifactId = "sheet-1") =>
    workbookSlot({ uid, kgID: "", artifactId })

  it("removes one account's spreadsheets and no other's", async () => {
    const mine = [of("user-a"), of("user-a", "sheet-2")]
    // Ids that begin with the removed one, and nobody's.
    const others = [
      of("user-ab"),
      of("user-a-b"),
      of("user"),
      workbookSlot({ uid: undefined, kgID: "" }),
    ]
    for (const key of [...mine, ...others]) await save(key)

    await forgetAccountWorkbooks("user-a")

    for (const key of mine)
      expect(await readStoredWorkbook(key)).toBeUndefined()
    for (const key of others)
      expect(await readStoredWorkbook(key)).toMatchObject({ dirty: true })
  })

  it("does not depend on the clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 9_000 })
    const session = openWorkbookSession()
    const record = { name: "QA.xlsx", dirty: true }
    await writeStoredWorkbook(of("user-a"), record, session)

    // Set back while the editor is open.
    vi.setSystemTime(1_000)
    await forgetAccountWorkbooks("user-a")
    await expect(
      writeStoredWorkbook(of("user-a"), record, session)
    ).rejects.toThrow()
    expect(await readStoredWorkbook(of("user-a"))).toBeUndefined()

    // And again before the account is added back.
    vi.setSystemTime(500)
    await writeStoredWorkbook(of("user-a"), record, openWorkbookSession())
    expect(await readStoredWorkbook(of("user-a"))).toMatchObject(record)
  })

  it("does not depend on the clock for one deleted file either", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 9_000 })
    const session = openWorkbookSession()
    const record = { name: "QA.xlsx", dirty: true }
    await writeStoredWorkbook(of("user-a"), record, session)
    vi.setSystemTime(1_000)
    await forgetStoredWorkbook("user-a", "", "sheet-1")
    await expect(
      writeStoredWorkbook(of("user-a"), record, session)
    ).rejects.toThrow()
  })

  it.each([
    ["user:1", ["user", "user:1:2", "user%3A1"]],
    ["user", ["user:1"]],
    ["user%2F1", ["user/1", "user"]],
  ])("keeps %s apart from ids that look like it", async (uid, others) => {
    for (const id of [uid, ...others]) await save(of(id))
    await forgetAccountWorkbooks(uid)
    expect(await readStoredWorkbook(of(uid))).toBeUndefined()
    for (const id of others)
      expect(await readStoredWorkbook(of(id))).toMatchObject({ dirty: true })
  })

  it("refuses a late write of an open editor, but not of a later one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000 })
    const session = openWorkbookSession()
    const record = { name: "QA.xlsx", dirty: true }
    vi.setSystemTime(2_000)
    await forgetAccountWorkbooks("user-a")

    await expect(
      writeStoredWorkbook(of("user-a"), record, session)
    ).rejects.toThrow()
    await writeStoredWorkbook(of("user-ab"), record, session)
    expect(await readStoredWorkbook(of("user-a"))).toBeUndefined()

    vi.setSystemTime(3_000)
    await writeStoredWorkbook(of("user-a"), record, openWorkbookSession())
    expect(await readStoredWorkbook(of("user-a"))).toMatchObject(record)
  })
})
