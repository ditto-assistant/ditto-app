import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import { AgentJobCard } from "./AgentJobCard"

afterEach(cleanup)
describe("task metadata action clearance", () => {
  it.each([
    ["running", true, "pr-24", 2],
    ["pending", true, "pr-24", 2],
    ["completed", true, "pr-12", 1],
    ["completed", false, undefined, 0],
  ] as const)(
    "reserves space for %s mutable=%s",
    (status, canMutate, reserved, actions) => {
      const { container } = render(() => (
        <AgentJobCard
          job={
            {
              id: "task",
              status,
              title: "Launch",
              prompt: "Launch",
              createdAt: new Date().toISOString(),
              timeoutSeconds: 600,
            } as AgentJob
          }
          canMutate={canMutate}
          onClick={vi.fn()}
          onCancel={vi.fn()}
          onDelete={vi.fn()}
        />
      ))
      const metadata = container.querySelector("button > div")!
      flush()
      expect(metadata).not.toBeNull()
      if (reserved) {
        flush()
        expect(metadata.classList.contains(reserved)).toBe(true)
      } else {
        flush()
        expect(metadata.className).not.toMatch(/pr-(12|24)/)
      }
      flush()
      expect(
        container.querySelectorAll(
          '[aria-label="Stop task"], [aria-label="Delete task"]'
        )
      ).toHaveLength(actions)
    }
  )
})
