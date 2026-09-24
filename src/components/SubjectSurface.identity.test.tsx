import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Subject } from "@/types/common"
import { SubjectRows } from "./SubjectSurface"

afterEach(cleanup)

const subject = (name: string, pairCount: number): Subject => ({
  id: "subject-1",
  subjectText: name,
  description: `description-${pairCount}`,
  pairCount,
})

describe("SubjectRows identity", () => {
  it("retains the row, reads current metadata, and removes safely", async () => {
    const [subjects, setSubjects] = createSignal([subject("Original", 1)])
    const onSelect = vi.fn()
    render(() => <SubjectRows subjects={subjects()} onSelect={onSelect} />)

    const row = screen.getByRole("button", { name: "View subject: Original" })
    setSubjects([subject("Updated", 2)])

    const updated = screen.getByRole("button", {
      name: "View subject: Updated",
    })
    expect(updated).toBe(row)
    await fireEvent.click(updated)
    expect(onSelect).toHaveBeenCalledWith({
      id: "subject-1",
      name: "Updated",
      description: "description-2",
      pairCount: 2,
    })

    setSubjects([])
    expect(screen.queryByRole("button", { name: /View subject:/ })).toBeNull()
  })
})
