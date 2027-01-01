/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  openInNewTab: vi.fn(),
  notifyError: vi.fn(),
  kgID: vi.fn<() => string | undefined>(() => "app_team_owner"),
}))

vi.mock("@/api/appTemplates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/appTemplates")>()),
  listAppTemplates: mocks.list,
  createAppFromTemplate: mocks.create,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.kgID,
}))
vi.mock("@/lib/deployedAppUrl", () => ({
  openDeployedAppInNewTab: mocks.openInNewTab,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))

import AppTemplateDialog from "./AppTemplateDialog"

const CRM = {
  id: "ditto-crm",
  name: "Ditto CRM",
  tagline: "A sales CRM",
  description: "Deals, leads and contacts.",
  category: "Sales",
  icon: "briefcase",
  projectDir: "crm",
  defaultAccess: "space" as const,
  features: ["Deals board grouped by stage"],
  fileCount: 6,
  database: true,
}

const instance = {
  templateId: "ditto-crm",
  projectDir: "sales-crm",
  serviceName: "ditto-app-cccccccccccc",
  serviceUrl: "https://ditto-app-cccccccccccc-uc.a.run.app",
  access: "space" as const,
  databaseId: "db1",
  fileCount: 6,
  accessPending: false,
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.kgID.mockImplementation(() => "app_team_owner")
})

const renderDialog = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <AppTemplateDialog open onOpenChange={() => {}} />
    </QueryClientProvider>
  ))

describe("AppTemplateDialog", () => {
  it("prevents held Enter from creating an app or reopening a template after Back", async () => {
    mocks.list.mockResolvedValue([CRM])
    renderDialog()
    const checkKeys = async (control: HTMLElement) => {
      const held = { key: "Enter", repeat: true }
      expect.soft(await fireEvent.keyDown(control, held)).toBe(false)
      expect(
        await fireEvent.keyDown(control, { ...held, isComposing: true })
      ).toBe(true)
      expect(await fireEvent.keyDown(control, { key: "Enter" })).toBe(true)
      expect(await fireEvent.keyDown(control, { key: " ", repeat: true })).toBe(
        true
      )
    }
    const card = () => screen.findByRole("button", { name: /Ditto CRM/ })
    await fireEvent.click(await card())
    await checkKeys(screen.getByLabelText(/Project folder/))
    await fireEvent.click(screen.getByRole("button", { name: "Back" }))
    await checkKeys(await card())
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it("creates an app in the active space and opens it", async () => {
    mocks.list.mockResolvedValue([CRM])
    mocks.create.mockResolvedValue(instance)
    renderDialog()
    await fireEvent.click(await screen.findByText("Ditto CRM"))
    const folder = screen.getByLabelText(/Project folder/) as HTMLInputElement
    expect(folder.value).toBe("crm")
    // Typed key by key: the space must survive until the next letter.
    await fireEvent.input(folder, { target: { value: "" } })
    for (const key of "Sales CRM ") {
      await fireEvent.input(folder, { target: { value: folder.value + key } })
    }
    expect(folder.value).toBe("sales-crm-")
    await fireEvent.click(screen.getByText("Create app"))
    expect(await screen.findByText("Ditto CRM is ready")).toBeTruthy()
    expect(mocks.create).toHaveBeenCalledWith("ditto-crm", {
      kg: "app_team_owner",
      projectDir: "sales-crm",
      access: "space",
    })
    await fireEvent.click(screen.getByText("Open app"))
    expect(mocks.openInNewTab).toHaveBeenCalledWith(
      instance.serviceUrl,
      expect.any(Function)
    )
  })

  it("says the folder is taken and stays on the form", async () => {
    mocks.list.mockResolvedValue([CRM])
    mocks.create.mockRejectedValue(new DittoHTTPError(409, "taken"))
    renderDialog()
    await fireEvent.click(await screen.findByText("Ditto CRM"))
    await fireEvent.click(screen.getByText("Create app"))
    expect(
      await screen.findByText(
        "This space already has a project with that name."
      )
    ).toBeTruthy()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("can make the app public", async () => {
    mocks.list.mockResolvedValue([CRM])
    mocks.create.mockResolvedValue({ ...instance, access: "public" })
    renderDialog()
    await fireEvent.click(await screen.findByText("Ditto CRM"))
    await fireEvent.click(screen.getByLabelText(/Anyone with the link/))
    await fireEvent.click(screen.getByText("Create app"))
    await screen.findByText("Ditto CRM is ready")
    expect(mocks.create.mock.calls[0][1].access).toBe("public")
  })

  it("reports a template list it could not load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.list.mockRejectedValue(new Error("down"))
    renderDialog()
    expect(
      await screen.findByText(
        "Couldn't load the templates. Try again in a moment."
      )
    ).toBeTruthy()
  })

  it("says so when there are no templates", async () => {
    mocks.list.mockResolvedValue([])
    renderDialog()
    expect(
      await screen.findByText("No app templates are available right now.")
    ).toBeTruthy()
  })

  it("does not create an app while the space is still resolving", async () => {
    // undefined is an unresolved Space; "" would be Personal Main.
    mocks.kgID.mockImplementation(() => undefined)
    mocks.list.mockResolvedValue([CRM])
    renderDialog()
    await fireEvent.click(await screen.findByText("Ditto CRM"))
    const submit = screen.getByText("Create app").closest("button")!
    expect(submit).toBeDisabled()
    await fireEvent.submit(submit.closest("form")!)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it("creates in Personal Main when that is the active graph", async () => {
    mocks.kgID.mockImplementation(() => "")
    mocks.list.mockResolvedValue([CRM])
    mocks.create.mockResolvedValue(instance)
    renderDialog()
    await fireEvent.click(await screen.findByText("Ditto CRM"))
    await fireEvent.click(screen.getByText("Create app"))
    await screen.findByText("Ditto CRM is ready")
    expect(mocks.create.mock.calls[0][1].kg).toBe("")
  })
})
