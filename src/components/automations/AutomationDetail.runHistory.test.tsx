/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { type Automation, AutomationSchema } from "@/api/automations"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

// A scheduled workflow's run history sorts like a workflow's: newest first by
// default, then oldest first or by status, and every row opens its run
// (DITTO-1983).

const mocks = vi.hoisted(() => ({
  runs: [] as unknown[],
  runNow: vi.fn(),
}))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
    get data() {
      return { runs: mocks.runs }
    },
  }),
  useRunAutomationNow: () => ({ isPending: false, mutate: mocks.runNow }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("./AutomationForm", () => ({ AutomationForm: () => null }))

import { AutomationDetail } from "./AutomationDetail"
import type { JSX } from "@solidjs/web"

vi.mock("@/hooks/usePlanCost")

const automation = AutomationSchema.parse({
  id: "a1",
  userId: "u1",
  name: "Morning brief",
  enabled: true,
  triggerType: "cron",
  cronExpr: "0 8 * * *",
  timezone: "UTC",
  executionMode: "agentic",
  allowedTools: [],
  autoApproveTools: [],
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
})
const run = (id: string, status: string, createdAt: string) => ({
  id,
  automationId: "a1",
  userId: "u1",
  status,
  trigger: "scheduled",
  costMillicents: 0,
  pendingActionsCount: 0,
  createdAt,
})

const show = (onSelectRun = vi.fn()) => {
  render(() => (
    <ConfirmationDialogProvider>
      <AutomationDetail
        automation={automation}
        onBack={() => {}}
        onSelectRun={onSelectRun}
        onDelete={() => {}}
        writable
      />
    </ConfirmationDialogProvider>
  ))
  return onSelectRun
}
const rowIds = () =>
  within(screen.getByTestId("run-history-list"))
    .getAllByRole("button")
    .map((b) => b.getAttribute("data-run-id"))
const sortBy = (value: string) => {
  fireEvent.change(screen.getByTestId("run-history-sort"), {
    target: { value },
  })
  // Solid 2 defers signal writes to the next flush.
  flush()
}

it("starts one run when Run now is double-clicked", async () => {
  mocks.runNow.mockResolvedValue({ id: "run-1" })
  const opened = Promise.withResolvers<string>()
  show(vi.fn((id: string) => opened.resolve(id)))
  const button = screen.getByRole("button", { name: "Run now" })
  button.click()
  button.click()
  expect(mocks.runNow).toHaveBeenCalledTimes(1)
  expect(await opened.promise).toBe("run-1")
})

it.each([true, false])(
  "ignores held Enter on the workflow toggle (enabled %s)",
  (enabled) => {
    render(() => (
      <ConfirmationDialogProvider>
        <AutomationDetail
          automation={{ ...automation, enabled }}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDelete={() => {}}
          writable
        />
      </ConfirmationDialogProvider>
    ))
    const toggle = screen.getByRole("button", {
      name: enabled ? "Pause workflow" : "Resume workflow",
    })
    expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(toggle, { key: "Enter", repeat: true })).toBe(
      false
    )
    expect(fireEvent.keyDown(toggle, { key: " ", repeat: true })).toBe(true)
  }
)

describe("a scheduled workflow's run history", () => {
  beforeEach(() => {
    // Deliberately out of order: the page must not trust the API's order.
    mocks.runs = [
      run("mid-done", "completed", "2026-10-02T08:00:00Z"),
      run("new-done", "completed", "2026-10-04T08:00:00Z"),
      run("old-failed", "failed", "2026-10-01T08:00:00Z"),
      run("waiting", "awaiting_approval", "2026-10-03T08:00:00Z"),
    ]
  })

  it("shows the newest run first by default", () => {
    show()
    expect(rowIds()).toEqual(["new-done", "waiting", "mid-done", "old-failed"])
  })

  it("sorts oldest first and by status", () => {
    show()
    sortBy("oldest")
    expect(rowIds()).toEqual(["old-failed", "mid-done", "waiting", "new-done"])
    sortBy("status")
    expect(rowIds()).toEqual(["waiting", "old-failed", "new-done", "mid-done"])
  })

  it("opens the run a row shows", () => {
    const onSelectRun = show()
    sortBy("status")
    fireEvent.click(
      within(screen.getByTestId("run-history-list")).getAllByRole("button")[0]
    )
    expect(onSelectRun).toHaveBeenCalledWith("waiting")
  })
})

// As the workflow's own page does (RecipeDetail, DITTO-5361).
it("keeps showing its workflow when the selection reads as none", () => {
  mocks.runs = [run("first", "succeeded", "2026-10-06T10:00:00Z")]
  const [selected, setSelected] = createSignal<Automation | null>(automation)
  render(() => (
    <ConfirmationDialogProvider>
      <AutomationDetail
        automation={selected() as Automation}
        onBack={() => {}}
        onSelectRun={() => {}}
        onDelete={() => {}}
        writable
      />
    </ConfirmationDialogProvider>
  ))

  setSelected(null)
  flush()

  expect(screen.getByRole("heading", { name: "Morning brief" })).toBeVisible()
  expect(rowIds()).toEqual(["first"])
})
