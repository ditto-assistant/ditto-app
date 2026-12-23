import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import { setTestFlags } from "@/test/featureFlags"
import {
  spawnResult,
  templatePreview,
  templateSummary,
} from "@/test/spaceTemplateFixtures"

const state = vi.hoisted(() => ({
  templates: [] as unknown[],
  listError: false,
  previews: {} as Record<string, unknown>,
  companies: [] as unknown[],
  spawn: vi.fn(),
  startOver: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  requestSettings: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useSpaceTemplates", () => ({
  useSpaceTemplates: () => ({
    get isSuccess() {
      return !state.listError
    },
    get isError() {
      return state.listError
    },
    isRefetchError: false,
    get data() {
      return state.listError ? undefined : { templates: state.templates }
    },
    refetch: vi.fn(),
  }),
  useSpaceTemplate: (id: () => string) => ({
    get isSuccess() {
      return !!state.previews[id()]
    },
    get isError() {
      return !!id() && !state.previews[id()]
    },
    isRefetchError: false,
    get data() {
      return state.previews[id()]
    },
    refetch: vi.fn(),
  }),
  // Like the real hook, a created Space is reported through onSpawned.
  useSpawnSpaceTemplate: (
    options: { onSpawned?: (result: unknown) => void } = {}
  ) => ({
    isPending: false,
    spawn: async (request: unknown) => {
      const result = await state.spawn(request)
      options.onSpawned?.(result)
      return result
    },
    startOver: state.startOver,
    aliasFor: (space: { appID: string }) => `alias-${space.appID}`,
  }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return { companies: state.companies }
    },
  }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: state.setActiveGraphAlias,
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: state.requestSettings,
}))
vi.mock("@/lib/surfaceLeaveGuard", () => ({
  runAfterSurfaceLeave: (action: () => void) => action(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: state.toastSuccess, info: vi.fn(), error: vi.fn() },
}))

// Plain wrappers keep the test on the dialog's copy and behaviour.
vi.mock("@/components/ui/dialog", async () => {
  const { Show } = await import("solid-js")
  const Wrap = (props: { children?: JSX.Element }) => (
    <div>{props.children}</div>
  )
  return {
    // Mounted closed and opened later, so `open` has to be read reactively.
    Dialog: (props: { open: boolean; children?: JSX.Element }) => (
      <Show when={props.open}>
        <div role="dialog">{props.children}</div>
      </Show>
    ),
    DialogContent: Wrap,
    DialogHeader: Wrap,
    DialogFooter: Wrap,
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
  }
})

import { SpaceTemplateGallery } from "./SpaceTemplateGallery"

const research = templateSummary()
const onboarding = templateSummary({
  id: "tpl-onboarding",
  name: "Customer onboarding",
  description: "The playbook and a kickoff follow-up.",
  visibility: "company",
  companyId: "org-1",
  companyName: "Omni Aura",
  canManage: false,
  sourceSpace: null,
})
const retired = templateSummary({
  id: "tpl-retired",
  name: "Writing room",
  retired: true,
  spawnable: false,
})

const rows = () =>
  screen
    .queryAllByTestId("space-template-row")
    .map((row) => row.getAttribute("data-template"))

beforeEach(() => {
  setTestFlags({ space_templates: true })
  state.templates = [research, onboarding, retired]
  state.listError = false
  state.previews = { "tpl-research": templatePreview() }
  state.companies = []
  state.spawn.mockReset()
  state.startOver.mockReset()
  state.setActiveGraphAlias.mockReset()
  state.requestSettings.mockReset()
  state.toastSuccess.mockReset()
})
afterEach(() => {
  cleanup()
  flush()
})

describe("SpaceTemplateGallery", () => {
  it("renders nothing while space_templates is off", () => {
    setTestFlags({})
    render(() => <SpaceTemplateGallery />)
    flush()
    expect(screen.queryByTestId("space-template-gallery")).toBeNull()
  })

  it("lists the templates that can be used, saying whose each one is", () => {
    render(() => <SpaceTemplateGallery />)
    flush()
    expect(rows()).toEqual(["tpl-research", "tpl-onboarding"])
    const shared = screen.getByRole("button", { name: /Customer onboarding/ })
    expect(shared).toHaveTextContent("Shared with Omni Aura")
    expect(
      screen.getByRole("button", { name: /Research desk/ })
    ).toHaveTextContent("Yours")
    expect(
      screen.getByRole("button", { name: /Research desk/ })
    ).toHaveTextContent("2 agents · 1 doc · 1 workflow")
  })

  it("filters by search and by whose templates", () => {
    render(() => <SpaceTemplateGallery />)
    flush()
    fireEvent.input(screen.getByTestId("space-template-search"), {
      target: { value: "playbook" },
    })
    flush()
    expect(rows()).toEqual(["tpl-onboarding"])

    fireEvent.input(screen.getByTestId("space-template-search"), {
      target: { value: "nothing like this" },
    })
    flush()
    expect(rows()).toEqual([])
    expect(screen.getByRole("status")).toHaveTextContent(
      'No template matches "nothing like this".'
    )

    fireEvent.input(screen.getByTestId("space-template-search"), {
      target: { value: "" },
    })
    flush()
    const groups = within(
      screen.getByRole("group", { name: "Whose templates" })
    )
    fireEvent.click(groups.getByRole("button", { name: "Yours" }))
    flush()
    expect(rows()).toEqual(["tpl-research"])
    expect(groups.getByRole("button", { name: "Yours" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("previews agents, docs, apps to connect and what is not copied", () => {
    render(() => <SpaceTemplateGallery />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Research desk/ }))
    flush()
    const dialog = within(screen.getByRole("dialog"))
    const agents = dialog.getByTestId("space-template-agents")
    expect(agents).toHaveTextContent("Research lead")
    expect(agents).toHaveTextContent("6 tools")
    expect(agents).toHaveTextContent("Cite every source")
    const docs = dialog.getByTestId("space-template-docs")
    expect(docs).toHaveTextContent("How we run research")
    expect(docs).toHaveTextContent("Markdown")
    expect(docs).toHaveTextContent("briefs/README.md")
    expect(dialog.getByTestId("space-template-workflows")).toHaveTextContent(
      "4 steps"
    )
    expect(dialog.getByTestId("space-template-schedules")).toHaveTextContent(
      "starts paused"
    )
    const apps = dialog.getByTestId("space-template-apps")
    expect(apps).toHaveTextContent("Notion")
    expect(apps).toHaveTextContent("You connect your own account")
    const excluded = dialog.getByTestId("space-template-excluded")
    expect(excluded).toHaveTextContent("Memories (214)")
    expect(excluded).toHaveTextContent("Access starts fresh.")
    // The name defaults to the template's Space name.
    expect(dialog.getByLabelText("New Space name")).toHaveValue("Research")
    // No organization to manage: no "Create in" choice.
    expect(dialog.queryByLabelText("Create in")).toBeNull()
  })

  it("creates the Space, switches into it and lists the next steps", async () => {
    state.companies = [
      { id: "org-1", name: "Omni Aura", kind: "company", role: "admin" },
      { id: "org-2", name: "Member only", kind: "company", role: "member" },
    ]
    state.spawn.mockResolvedValue(spawnResult())
    render(() => <SpaceTemplateGallery />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Research desk/ }))
    flush()
    const dialog = within(screen.getByRole("dialog"))
    fireEvent.input(dialog.getByLabelText("New Space name"), {
      target: { value: "Research for Q1" },
    })
    const where = dialog.getByLabelText("Create in") as HTMLSelectElement
    expect([...where.options].map((o) => o.textContent)).toEqual([
      "Personal",
      "Omni Aura",
    ])
    fireEvent.change(where, { target: { value: "org-1" } })
    flush()
    fireEvent.click(dialog.getByRole("button", { name: "Create Space" }))

    await waitFor(() =>
      expect(state.setActiveGraphAlias).toHaveBeenCalledWith("alias-app-new")
    )
    expect(state.spawn).toHaveBeenCalledWith({
      templateId: "tpl-research",
      name: "Research for Q1",
      companyId: "org-1",
      version: 2,
    })
    expect(state.toastSuccess).toHaveBeenCalledWith(
      "Created Research (copy) from a template"
    )
    flush()
    const steps = within(screen.getByTestId("space-template-next-steps"))
    expect(steps.getByText(/Connect your own account for Notion/)).toBeTruthy()
    expect(steps.getByText(/1 schedule is paused/)).toBeTruthy()
    fireEvent.click(steps.getByRole("button", { name: "Open Connectors" }))
    expect(state.requestSettings).toHaveBeenCalledWith("apps")
  })

  it("starts one create however often Create is pressed before the result shows", async () => {
    let finish: (value: unknown) => void = () => {}
    state.spawn.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <SpaceTemplateGallery />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Research desk/ }))
    flush()
    const dialog = within(screen.getByRole("dialog"))
    const create = dialog.getByRole("button", { name: "Create Space" })
    fireEvent.click(create)
    flush()
    fireEvent.click(create)
    fireEvent.click(create)
    expect(state.spawn).toHaveBeenCalledTimes(1)
    finish(spawnResult())
    await waitFor(() =>
      expect(state.setActiveGraphAlias).toHaveBeenCalledTimes(1)
    )
    expect(state.spawn).toHaveBeenCalledTimes(1)
  })

  it("starts a fresh request each time a template is opened", () => {
    render(() => <SpaceTemplateGallery />)
    flush()
    const before = state.startOver.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: /Research desk/ }))
    flush()
    expect(state.startOver.mock.calls.length).toBeGreaterThan(before)
  })

  it("says when templates couldn't load", () => {
    state.listError = true
    render(() => <SpaceTemplateGallery />)
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Templates couldn't load."
    )
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
  })
})
