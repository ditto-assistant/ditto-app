/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AutomationSchema } from "@/api/automations"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    status: "ready",
    kgID: "",
    canWrite: true,
  }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useCreateAutomation: () => ({ isPending: false, mutate: mocks.create }),
  useUpdateAutomation: () => ({ isPending: false, mutate: mocks.update }),
  useAutomationTools: () => ({
    isPending: false,
    isSuccess: true,
    data: { tools: [], limits: { minCronIntervalSeconds: 60 } },
  }),
  useWorkflowTemplates: () => ({
    isPending: false,
    isSuccess: true,
    data: { templates: [] },
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: () => ({
    isPending: false,
    isSuccess: true,
    data: { recipes: [] },
  }),
}))
vi.mock("@/hooks/useAutoModelSelection", () => ({
  useAvailableModels: () => ({ data: [] }),
}))
vi.mock("@/hooks/useDraftAutosave", () => ({
  useDraftAutosave: () => ({
    autosave: vi.fn(),
    stop: vi.fn(async () => null),
    saving: () => false,
    pending: () => false,
    savedId: () => null,
    discard: vi.fn(),
  }),
}))

import { AutomationForm } from "./AutomationForm"

describe("AutomationForm completed_by_limit edit behavior", () => {
  beforeEach(() => {
    mocks.create.mockReset()
    mocks.update.mockReset()
  })

  it("PATCHes an existing completed_by_limit automation instead of creating a new draft", async () => {
    mocks.update.mockResolvedValueOnce({ id: "auto-completed-1" })
    const onDone = vi.fn()
    const completed = AutomationSchema.parse({
      id: "auto-completed-1",
      userId: "u1",
      name: "Weekday brief",
      enabled: false,
      status: "completed_by_limit",
      triggerType: "cron",
      cronExpr: "0 8 * * 1-5",
      timezone: "UTC",
      executionMode: "agentic",
      goal: "Write morning brief",
      allowedTools: [],
      autoApproveTools: [],
      maxRuns: 5,
      runCount: 5,
      runsCompleted: 5,
      runsReserved: 5,
      runsRemaining: 0,
      completionReason: "max_runs_reached",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-05T08:00:00Z",
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <AutomationForm automation={completed} onDone={onDone} />
      </QueryClientProvider>
    ))

    // The Edit button that opened this is gone, so focus lands on the title.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Edit automation" })
      )
    )

    const submit = screen.getByRole("button", { name: /save/i })
    fireEvent.click(submit)

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: "auto-completed-1" })
    )
    expect(mocks.create).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})
