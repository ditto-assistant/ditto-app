import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SlackBotPanel } from "./AppsTabContent"
import { toggleReadSpace } from "./SlackReadScope"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  mutate: vi.fn(() => Promise.resolve()),
  install: {} as Record<string, unknown>,
  graphs: [] as Record<string, unknown>[],
  setGraphs: (_: Record<string, unknown>[] | undefined) => {},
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
  useAccessibleKnowledgeGraphs: () => {
    const [graphs, setGraphs] = createSignal<
      Record<string, unknown>[] | undefined
    >(mocks.graphs)
    mocks.setGraphs = setGraphs
    return {
      get data() {
        const knowledgeGraphs = graphs()
        return knowledgeGraphs && { knowledgeGraphs }
      },
      get isPending() {
        return !graphs()
      },
      get isSuccess() {
        return !!graphs()
      },
      isError: false,
    }
  },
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

it.each([
  ["as the central Space", ["central"]],
  ["by its id", ["app_launch"]],
  ["both ways", ["central", "app_launch"]],
])(
  "asks nothing more once the central Space is chosen, and shows one picker, when the list names it %s",
  (_, readGraphIds) => {
    show({ readGraphIds, memorySavesEnabled: true }, "app_launch")
    expect(screen.queryByText(/Choose a Space your team shares/)).toBeNull()
    expect(
      screen.getAllByRole("combobox", { name: "Central Space" })
    ).toHaveLength(1)
  }
)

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
  expect(onlyCentral().checked).toBe(true)
  expect(others().checked).toBe(false)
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

it("asks for a choice that arrives without a click, as from the arrow keys", () => {
  show({ readGraphIds: ["central"] }, "app_launch")
  others().checked = true
  fireEvent.change(others())
  flush()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(onlyCentral().checked).toBe(true)
  expect(others().checked).toBe(false)
})

it.each([
  ["with a central Space", "app_launch"],
  ["without one", ""],
])("asks before the last Space of a list is unchecked, %s", (_, central) => {
  show({ readGraphIds: ["app_sales"] }, central)
  const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Sales" })
  fireEvent.click(box)
  flush()
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(box.checked).toBe(true)
  mocks.confirm.mock.calls[0][0].onConfirm()
  flush()
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { settings: { readGraphIds: [] } },
  })
})

it("shows a list with the central Space's id alone as only the central Space", () => {
  show({ readGraphIds: ["app_launch", "app_sales"] }, "app_launch")
  expect(others().checked).toBe(true)
  fireEvent.click(screen.getByRole("checkbox", { name: "Sales" }))
  flush()
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { settings: { readGraphIds: ["app_launch"] } },
  })
  expect(onlyCentral().checked).toBe(true)
  expect(others().checked).toBe(false)
  expect(picker()).toHaveDisplayValue("Launch")
  expect(screen.queryByRole("checkbox", { name: "Launch" })).toBeNull()
  // From here it widens like the choice it is shown as.
  fireEvent.click(others())
  flush()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  expect(mocks.mutate).toHaveBeenCalledOnce()
})

it.each([
  ["by its id", ["app_launch"], ["app_sales"]],
  ["twice", ["central", "app_launch"], ["central", "app_sales"]],
])(
  "moves channels on with the central Space when the list names it %s",
  (_, list, want) => {
    show({ readGraphIds: list, maxTurns: 8 }, "app_launch")
    fireEvent.change(picker()!, { target: { value: "app_sales" } })
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
      installId: "i1",
      patch: {
        settings: { readGraphIds: want, maxTurns: 8 },
        defaultKgId: "app_sales",
      },
    })
  }
)

it.each([
  ["saved", true, ["app_sales"]],
  ["refused", false, ["app_launch"]],
])(
  "takes no other edit until the new central Space is %s",
  async (_, saved, want) => {
    const [settings, setSettings] = createSignal<Record<string, unknown>>({
      readGraphIds: ["app_launch"],
    })
    const [central, setCentral] = createSignal("app_launch")
    mocks.install = {
      id: "i1",
      teamId: "T1",
      teamName: "Acme",
      get settings() {
        return settings()
      },
      get defaultKgId() {
        return central()
      },
    }
    render(() => <SlackBotPanel />)
    flush()
    let settle = () => {}
    mocks.mutate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = () => {
            if (!saved) return reject(new Error("refused"))
            setSettings({ readGraphIds: ["app_sales"] })
            setCentral("app_sales")
            resolve()
          }
        })
    )
    const turns = () => screen.getByRole("spinbutton", { name: /Tool calls/ })
    const saves = () =>
      screen.getByRole("switch", { name: "Save channel memories" })
    expect(turns()).toBeEnabled()
    fireEvent.change(picker()!, { target: { value: "app_sales" } })
    flush()
    for (const control of [turns(), saves(), picker()!, onlyCentral()])
      expect(control).toBeDisabled()
    fireEvent.click(saves())
    expect(mocks.mutate).toHaveBeenCalledOnce()

    settle()
    await waitFor(() => expect(turns()).toBeEnabled())
    expect(onlyCentral().checked).toBe(true)
    fireEvent.change(turns(), { target: { value: "8" } })
    expect(mocks.mutate).toHaveBeenLastCalledWith({
      installId: "i1",
      patch: { settings: { readGraphIds: want, maxToolCalls: 8 } },
    })
  }
)

it.each([
  ["every shared Space", []],
  ["chosen Spaces", ["app_launch", "app_sales"]],
])("changes only the central Space while channels read %s", (_, list) => {
  show({ readGraphIds: list, memorySavesEnabled: true }, "app_launch")
  fireEvent.change(picker()!, { target: { value: "app_sales" } })
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { defaultKgId: "app_sales" },
  })
})

it("unchecks one of several Spaces without a question", () => {
  show({ readGraphIds: ["app_launch", "app_sales"] })
  fireEvent.click(screen.getByRole("checkbox", { name: "Sales" }))
  flush()
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    installId: "i1",
    patch: { settings: { readGraphIds: ["app_launch"] } },
  })
})

it("keeps the chosen central Space selected when the list loads and refreshes", () => {
  const graphs = mocks.graphs
  show({ readGraphIds: ["central"] }, "app_sales")
  const value = () => (picker() as HTMLSelectElement).value
  mocks.setGraphs(undefined)
  flush()
  expect(value()).toBe("app_sales")
  mocks.setGraphs(graphs)
  flush()
  expect(value()).toBe("app_sales")
  mocks.setGraphs(graphs.map((graph) => ({ ...graph })))
  flush()
  expect(value()).toBe("app_sales")
})

it.each([
  ["write to", { canRead: false }],
  ["read", { canWrite: false }],
])("names a central Space the person can only %s", (_, access) => {
  mocks.graphs = [{ ...space("app_launch", "Launch"), ...access }]
  show({ readGraphIds: ["central"] }, "app_launch")
  expect(screen.queryByRole("alert")).toBeNull()
  expect(picker()).toHaveDisplayValue("Launch")
})

it("says when the central Space is gone, but not while the list loads", () => {
  show({ readGraphIds: ["central"] }, "app_old")
  expect(screen.getByRole("alert")).toHaveTextContent(
    "The central Space isn't available anymore"
  )
  expect(picker()).toHaveDisplayValue("Unavailable Space")
  mocks.setGraphs(undefined)
  flush()
  expect(screen.queryByRole("alert")).toBeNull()
})
