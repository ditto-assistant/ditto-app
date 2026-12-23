import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WorkflowTemplatesResponseSchema } from "@/api/workflowTemplates"
import fixture from "@/simulator/fixtures/workflowTemplates.json"
import { starterId, WorkflowStarter } from "./WorkflowStarter"

const catalog = WorkflowTemplatesResponseSchema.parse(fixture)
const create = vi.fn()
let existing: { id: string } | null = null
let ready = true
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useWorkflowTemplates: () => ({
    isSuccess: true,
    data: ready ? catalog : { templates: [] },
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ mutate: create }),
  useRecipeByKey: () => ({
    isSuccess: true,
    isFetchedAfterMount: true,
    data: existing,
  }),
}))

function mount(
  id: "weekly-meal-plan" | "weekly-wins" | "follow-up-tracker" = "weekly-wins",
  personal = true
) {
  const open = vi.fn()
  render(() => (
    <WorkflowStarter
      id={id}
      personal={personal}
      onOpen={open}
      onDismiss={vi.fn()}
    />
  ))
  flush()
  return open
}
afterEach(() => {
  cleanup()
  create.mockReset()
  existing = null
  ready = true
})

describe("shared workflow starters", () => {
  it("only accepts single, curated template IDs", () => {
    for (const value of [
      undefined,
      "custom",
      ["weekly-wins"],
      "weekly-wins&run=true",
      "constructor",
    ]) {
      expect(starterId(value)).toBeNull()
    }
  })
  it.each(["weekly-meal-plan", "weekly-wins", "follow-up-tracker"] as const)(
    "only applies %s on click and opens the saved workflow",
    async (id) => {
      expect(starterId(id)).toBe(id)
      const open = mount(id)
      expect(create).not.toHaveBeenCalled()
      create.mockResolvedValue({ id: "saved" })
      const add = screen.getByRole("button", { name: "Add to my workflows" })
      fireEvent.click(add)
      fireEvent.click(add)
      await waitFor(() => expect(open).toHaveBeenCalledWith("saved"))
      expect(create).toHaveBeenCalledTimes(1)
      const spec = create.mock.calls[0][0]
      expect(spec.steps).toEqual(
        catalog.templates.find((item) => item.id === id)?.spec.steps
      )
      expect(spec.idempotencyKey).toBe("personal-starter:" + id)
      expect(spec.scheduled).toBe(false)
      expect(spec.plan.cron).toBe("")
      expect(spec).not.toHaveProperty("schedule")
    }
  )
  it("reopens the previous copy without writing", () => {
    existing = { id: "already-saved" }
    const open = mount()
    fireEvent.click(screen.getByRole("button", { name: "Open my workflow" }))
    expect(open).toHaveBeenCalledWith("already-saved")
    expect(create).not.toHaveBeenCalled()
  })
  it("does not offer an install in a shared space", () => {
    mount("weekly-wins", false)
    expect(screen.queryByText("Add to my workflows")).toBeNull()
    expect(screen.getByText(/Switch to your personal/)).toBeTruthy()
  })
  it("handles catalog removal without saving a stale recipe", () => {
    ready = false
    mount()
    expect(screen.getByText(/unavailable/)).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
  })
})
