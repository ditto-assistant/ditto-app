/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import { DittoHTTPError } from "@/types/errors"

const [uid, setUID] = createSignal("member-a")

const mocks = vi.hoisted(() => ({
  getAccess: vi.fn(),
  setAccess: vi.fn(),
  openInNewTab: vi.fn(),
  notifyError: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

vi.mock("@/api/deployedApps", () => ({
  getDeployedAppAccess: mocks.getAccess,
  setDeployedAppAccess: mocks.setAccess,
}))
vi.mock("@/lib/deployedAppUrl", () => ({
  forgetDeployedApp: () => {},
  deployedAppServiceName: (url: string) =>
    /(ditto-app-[a-f0-9]{12})/.exec(url)?.[1],
  openDeployedAppInNewTab: mocks.openInNewTab,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: uid() }) }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, info: mocks.toastInfo },
}))

import LiveAppBar from "./LiveAppBar"

const URL = "https://ditto-app-0123456789ab-uc.a.run.app"
const row = (access: "public" | "space", canManage = true) => ({
  serviceName: "ditto-app-0123456789ab",
  kgId: "app_1_owner",
  projectDir: "crm",
  access,
  canManage,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setUID("member-a")
})

const renderBar = () => render(() => <LiveAppBar serviceUrl={URL} />)

describe("LiveAppBar", () => {
  it("reads the access of the service the app is deployed as", async () => {
    mocks.getAccess.mockResolvedValue(row("public"))
    renderBar()
    expect(await screen.findByText("Anyone with the link")).toBeTruthy()
    expect(mocks.getAccess).toHaveBeenCalledWith("ditto-app-0123456789ab")
  })

  it("shows the mode but no toggle to a member who cannot manage it", async () => {
    mocks.getAccess.mockResolvedValue(row("space", false))
    renderBar()
    expect(await screen.findByText("Space members only")).toBeTruthy()
    expect(screen.queryByText("Make public")).toBeNull()
  })

  it.each([
    ["the app is not registered", new DittoHTTPError(404, "app not found")],
    [
      "the backend has access settings switched off",
      new DittoHTTPError(503, "off", {
        payload: { code: "deployed_apps_unavailable" },
      }),
    ],
  ])("shows only Open app when %s", async (_, error) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const read = Promise.withResolvers<never>()
    mocks.getAccess.mockReturnValue(read.promise)
    renderBar()
    flush()
    read.reject(error)
    await read.promise.catch(() => {})
    await Promise.resolve()
    flush()
    expect(mocks.getAccess).toHaveBeenCalledOnce()
    expect(warn).not.toHaveBeenCalled()
    expect(screen.queryByText("Couldn't load who can open this app")).toBeNull()
    expect(screen.queryByText("Anyone with the link")).toBeNull()
    expect(screen.getByText("Open app")).toBeTruthy()
  })

  it("reads the access again for another account", async () => {
    mocks.getAccess.mockResolvedValue(row("public"))
    renderBar()
    expect(await screen.findByText("Make private to space")).toBeTruthy()
    mocks.getAccess.mockResolvedValue(row("public", false))
    setUID("member-b")
    flush()
    expect(screen.queryByText("Make private to space")).toBeNull()
    expect(await screen.findByText("Anyone with the link")).toBeTruthy()
    expect(screen.queryByText("Make private to space")).toBeNull()
    expect(mocks.getAccess).toHaveBeenCalledTimes(2)
  })

  it("says so when the access cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.getAccess.mockRejectedValue(new Error("500"))
    renderBar()
    expect(
      await screen.findByText("Couldn't load who can open this app")
    ).toBeTruthy()
    expect(screen.getByText("Open app")).toBeTruthy()
  })

  it("makes a public app private to its space", async () => {
    mocks.getAccess.mockResolvedValue(row("public"))
    mocks.setAccess.mockResolvedValue(row("space"))
    renderBar()
    fireEvent.click(await screen.findByText("Make private to space"))
    expect(await screen.findByText("Space members only")).toBeTruthy()
    expect(mocks.setAccess).toHaveBeenCalledWith(
      "ditto-app-0123456789ab",
      "space"
    )
    expect(screen.getByText("Make public")).toBeTruthy()
  })

  it("keeps the current mode and reports when the change fails", async () => {
    mocks.getAccess.mockResolvedValue(row("space"))
    mocks.setAccess.mockRejectedValue(new Error("403"))
    const reported = Promise.withResolvers<void>()
    mocks.notifyError.mockImplementationOnce(() => reported.resolve())
    renderBar()
    fireEvent.click(await screen.findByText("Make public"))
    await reported.promise
    expect(screen.getByText("Space members only")).toBeTruthy()
  })

  it("shows the saved mode when the app's own policy is still pending", async () => {
    mocks.getAccess
      .mockResolvedValueOnce(row("public"))
      .mockResolvedValueOnce(row("space"))
    mocks.setAccess.mockRejectedValue(
      new DittoHTTPError(503, "pending", {
        payload: { code: "deployed_app_access_pending" },
      })
    )
    renderBar()
    fireEvent.click(await screen.findByText("Make private to space"))
    expect(await screen.findByText("Space members only")).toBeTruthy()
    expect(mocks.toastInfo).toHaveBeenCalled()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("does not show the old mode as current when the re-read fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.getAccess
      .mockResolvedValueOnce(row("public"))
      .mockRejectedValueOnce(new Error("500"))
    mocks.setAccess.mockRejectedValue(
      new DittoHTTPError(503, "pending", {
        payload: { code: "deployed_app_access_pending" },
      })
    )
    renderBar()
    fireEvent.click(await screen.findByText("Make private to space"))
    expect(
      await screen.findByText("Couldn't load who can open this app")
    ).toBeTruthy()
    expect(screen.queryByText("Anyone with the link")).toBeNull()
  })

  it("opens the live app without waiting for the access read", () => {
    mocks.getAccess.mockReturnValue(new Promise(() => {}))
    renderBar()
    fireEvent.click(screen.getByText("Open app"))
    expect(mocks.openInNewTab).toHaveBeenCalledWith(URL, expect.any(Function))
    expect(screen.queryByText("Make public")).toBeNull()
  })
})
