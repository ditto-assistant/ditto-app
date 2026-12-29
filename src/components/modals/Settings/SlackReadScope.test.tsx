import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SlackBotPanel } from "./AppsTabContent"
import { toggleReadSpace } from "./SlackReadScope"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  mutate: vi.fn(() => Promise.resolve()),
  install: {} as Record<string, unknown>,
  graphs: [] as Record<string, unknown>[],
}))
vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    isPending: false,
    isSuccess: true,
    isError: false,
    data: { connected: true, installs: [mocks.install] },
  }),
  useSlackOAuth: () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    isConnecting: () => false,
  }),
  useUpdateSlackInstall: () => ({ mutate: mocks.mutate, isPending: false }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: mocks.graphs },
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: () => ({ data: { tools: [] }, isPending: false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))

const space = (kgID: string, name: string) => ({
  kgID,
  name,
  appName: name,
  displayName: name,
  canWrite: true,
  canRead: true,
  isMain: false,
})
const show = (settings: Record<string, unknown>, defaultKgId = "") => {
  mocks.install = {
    id: "i1",
    teamId: "T1",
    teamName: "Acme",
    settings,
    defaultKgId,
  }
  render(() => <SlackBotPanel />)
  flush()
}
const onlyCentral = () =>
  screen.getByRole<HTMLInputElement>("radio", {
    name: /Only the central Space/,
  })
const others = () =>
  screen.getByRole<HTMLInputElement>("radio", {
    name: /Other shared Spaces too/,
  })
const picker = () => screen.queryByRole("combobox", { name: "Central Space" })

beforeEach(() => {
  mocks.graphs = [space("app_launch", "Launch"), space("app_sales", "Sales")]
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("shows a new install its central Space and lets it be chosen without saving", () => {
  show({ readGraphIds: ["central"] })
  expect(onlyCentral().checked).toBe(true)
  expect(
    screen.getByText(
      "In channels, Ditto answers only from your team's central Space."
    )
  ).toBeInTheDocument()
  expect(
    screen.getByText(/Choose a Space your team shares/)
  ).toBeInTheDocument()
  expect(screen.queryAllByRole("checkbox", { name: "Launch" })).toHaveLength(0)
  fireEvent.change(picker()!, { target: { value: "app_launch" } })
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { defaultKgId: "app_launch" },
  })
})

it("says to create a Space when there is none to choose", () => {
  mocks.graphs = []
  show({ readGraphIds: ["central"] })
  expect(
    screen.getByText(/Create a Space your team shares/)
  ).toBeInTheDocument()
})

it("asks nothing more once the central Space is chosen, and shows one picker", () => {
  show({ readGraphIds: ["central"], memorySavesEnabled: true }, "app_launch")
  expect(screen.queryByText(/Choose a Space your team shares/)).toBeNull()
  expect(
    screen.getAllByRole("combobox", { name: "Central Space" })
  ).toHaveLength(1)
})

it("leaves an existing install as it is", () => {
  show({})
  expect(others().checked).toBe(true)
  expect(onlyCentral().checked).toBe(false)
  expect(
    screen.getByText("Reading from all accessible workspaces.")
  ).toBeInTheDocument()
  expect(picker()).toBeNull()
  fireEvent.click(others())
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(mocks.mutate).not.toHaveBeenCalled()
})

it("widens only after the person confirms what changes", () => {
  show({ readGraphIds: ["central"] }, "app_launch")
  fireEvent.click(others())
  flush()
  expect(mocks.mutate).not.toHaveBeenCalled()
  const dialog = mocks.confirm.mock.calls[0][0]
  expect(dialog.content).toBe(
    "In channels, Ditto also answers from other shared Spaces the asking person has access to. Everyone in the channel can read what it quotes."
  )
  dialog.onConfirm()
  flush()
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { settings: { readGraphIds: [] } },
  })
  expect(others().checked).toBe(true)
})

it("narrows to the central Space without a question", () => {
  show({ maxTurns: 8 })
  fireEvent.click(onlyCentral())
  flush()
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { settings: { maxTurns: 8, readGraphIds: ["central"] } },
  })
})

it("never empties a list that follows the central Space", () => {
  const list = ["central", "app_sales"]
  expect(toggleReadSpace(list, "app_launch", "app_sales", false)).toEqual([
    "central",
  ])
  expect(toggleReadSpace(list, "app_launch", "app_launch", false)).toEqual([
    "app_sales",
  ])
  expect(
    toggleReadSpace(["central"], "app_launch", "app_launch", false)
  ).toEqual(["central"])
  expect(toggleReadSpace(["app_sales"], "", "app_sales", false)).toEqual([])
})
