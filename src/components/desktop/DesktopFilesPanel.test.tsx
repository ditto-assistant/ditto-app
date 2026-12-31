import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesktopGrantedFolder } from "@/types/desktopCapabilities"

const mocks = vi.hoisted(() => ({ flag: true }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u-1" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => mocks.flag }))

import DesktopFilesPanel from "./DesktopFilesPanel"

let folders: DesktopGrantedFolder[]
const choose = vi.fn()
const remove = vi.fn()

beforeEach(() => {
  mocks.flag = true
  folders = [
    { id: "a", name: "Work", path: "/Users/me/Work", available: true },
    { id: "b", name: "Old", path: "/Users/me/Old", available: false },
  ]
  choose.mockReset()
  remove.mockReset().mockImplementation((_uid: string, id: string) => {
    folders = folders.filter((folder) => folder.id !== id)
    return Promise.resolve({ ok: true, value: true })
  })
  window.dittoDesktop = {
    capabilities: {
      filesStatus: () =>
        Promise.resolve({ ok: true, value: { folders, connected: false } }),
      filesChooseFolder: choose,
      filesRemoveFolder: remove,
      onEvent: () => () => {},
    },
  } as unknown as Window["dittoDesktop"]
})

afterEach(() => {
  cleanup()
  delete window.dittoDesktop
})

describe("DesktopFilesPanel", () => {
  it("lists granted folders and removes one", async () => {
    render(() => <DesktopFilesPanel />)
    expect(await screen.findByText("/Users/me/Work")).toBeInTheDocument()
    expect(screen.getByText("Moved or removed. Add it again.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Remove Work" }))
    await waitFor(() => expect(screen.queryByText("Work")).toBeNull())
    expect(remove).toHaveBeenCalledWith("u-1", "a")
  })

  it("adds a folder, and says why one was refused", async () => {
    choose.mockResolvedValueOnce({
      ok: true,
      value: { added: false, reason: "too-broad" },
    })
    render(() => <DesktopFilesPanel />)
    await screen.findByText("Work")
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }))
    expect(await screen.findByRole("status")).toHaveTextContent(
      /covers too much/
    )
    choose.mockImplementationOnce(() => {
      folders = [
        ...folders,
        { id: "c", name: "Taxes", path: "/Users/me/Taxes", available: true },
      ]
      return Promise.resolve({ ok: true, value: { added: true } })
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add folder" })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }))
    expect(await screen.findByText("Taxes")).toBeInTheDocument()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("drops the read error once the list loads", async () => {
    const api = window.dittoDesktop!.capabilities!
    const status = api.filesStatus
    let emit: (event: unknown) => void = () => {}
    api.filesStatus = () => Promise.reject(new Error("offline"))
    api.onEvent = (callback) => {
      emit = callback as typeof emit
      return () => {}
    }
    render(() => <DesktopFilesPanel />)
    expect(await screen.findByRole("status")).toHaveTextContent(/Couldn't read/)
    api.filesStatus = status
    emit({ scope: "files", type: "folders" })
    expect(await screen.findByText("Work")).toBeInTheDocument()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("still lets folders be removed once the feature is off", async () => {
    mocks.flag = false
    render(() => <DesktopFilesPanel />)
    expect(
      await screen.findByRole("button", { name: "Remove Work" })
    ).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Add folder" })).toBeNull()
  })
})
