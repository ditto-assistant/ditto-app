/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getAccess: vi.fn(),
  setAccess: vi.fn(),
  openInNewTab: vi.fn(),
  notifyError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/api/deployedApps", () => ({
  getDeployedAppAccess: mocks.getAccess,
  setDeployedAppAccess: mocks.setAccess,
}))
vi.mock("@/lib/deployedAppUrl", () => ({
  openDeployedAppInNewTab: mocks.openInNewTab,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("sonner-solid", () => ({ toast: { success: mocks.toastSuccess } }))

import V2LiveAppBar from "./V2LiveAppBar"

const URL = "https://ditto-app-0123456789ab-uc.a.run.app"
const row = (access: "public" | "space") => ({
  serviceName: "ditto-app-0123456789ab",
  kgId: "app_1_owner",
  projectDir: "crm",
  access,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const renderBar = () =>
  render(() => (
    <V2LiveAppBar serviceUrl={URL} kgId="app_1_owner" projectDir="crm" />
  ))

describe("V2LiveAppBar", () => {
  it("reads the app's access for its space and project", async () => {
    mocks.getAccess.mockResolvedValue(row("public"))
    renderBar()
    expect(await screen.findByText("Anyone with the link")).toBeTruthy()
    expect(mocks.getAccess).toHaveBeenCalledWith("app_1_owner", "crm")
  })

  it("makes a public app private to its space", async () => {
    mocks.getAccess.mockResolvedValue(row("public"))
    mocks.setAccess.mockResolvedValue(row("space"))
    renderBar()
    fireEvent.click(await screen.findByText("Make private to space"))
    expect(await screen.findByText("Space members only")).toBeTruthy()
    expect(mocks.setAccess).toHaveBeenCalledWith("app_1_owner", "crm", "space")
    expect(screen.getByText("Make public")).toBeTruthy()
  })

  it("keeps the current mode and reports when the change fails", async () => {
    mocks.getAccess.mockResolvedValue(row("space"))
    mocks.setAccess.mockRejectedValue(new Error("403"))
    renderBar()
    fireEvent.click(await screen.findByText("Make public"))
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalled())
    expect(screen.getByText("Space members only")).toBeTruthy()
  })

  it("opens the live app without waiting for the access read", () => {
    mocks.getAccess.mockReturnValue(new Promise(() => {}))
    renderBar()
    fireEvent.click(screen.getByText("Open app"))
    expect(mocks.openInNewTab).toHaveBeenCalledWith(URL)
    expect(screen.queryByText("Make public")).toBeNull()
  })
})
