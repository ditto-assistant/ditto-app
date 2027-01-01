import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { AgentWorkflow } from "@/api/agentWorkflows"
import { AgentWorkflowCard } from "./AgentWorkflowCard"

vi.mock("@/hooks/usePlanCost")

const workflow = {
  id: "workflow-short",
  goal: "QA",
  status: "running",
  plan: null,
  actualMillicents: 0,
  estimatedMillicents: 0,
  createdAt: "2026-10-09T06:00:00Z",
} as AgentWorkflow

describe("workflow Cancel clearance", () => {
  it.each([
    ["running", true, true],
    ["completed", true, false],
    ["running", false, false],
  ] as const)(
    "reserves metadata space for %s mutable=%s",
    (status, canMutate, hasCancel) => {
      const { container } = render(() => (
        <AgentWorkflowCard
          workflow={{ ...workflow, status }}
          canMutate={canMutate}
          onClick={() => {}}
          onCancel={async () => {}}
        />
      ))
      const metadata = container.querySelector("button > div")!
      flush()
      expect(metadata.classList.contains("pr-12")).toBe(hasCancel)
      flush()
      expect(
        Boolean(screen.queryByRole("button", { name: "Cancel workflow" }))
      ).toBe(hasCancel)
    }
  )

  it("keeps Cancel focusable and separate from opening the workflow", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined)
    const open = vi.fn()
    render(() => (
      <AgentWorkflowCard
        workflow={workflow}
        canMutate
        onClick={open}
        onCancel={cancel}
      />
    ))
    const button = screen.getByRole("button", { name: "Cancel workflow" })
    button.focus()
    flush()
    expect(button).toHaveFocus()
    await fireEvent.click(button)
    flush()
    expect(cancel).toHaveBeenCalledWith("workflow-short")
    flush()
    expect(open).not.toHaveBeenCalled()
  })
})
