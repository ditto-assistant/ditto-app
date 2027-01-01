/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ pending: true, queued: false }))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isSuccess: true,
    isError: false,
  }),
}))
vi.mock("@/hooks/useSpaceMerge", () => ({
  useSpaceMergePreview: () => ({
    data: undefined,
    isError: false,
    isFetching: false,
  }),
  useMergeSpace: () => ({
    mutation: { isPending: state.pending, mutate: vi.fn() },
    queued: () => state.queued,
  }),
}))

import SpaceMergeDialog from "./SpaceMergeDialog"

function open() {
  const onOpenChange = vi.fn()
  render(() => <SpaceMergeDialog open onOpenChange={onOpenChange} />)
  flush()
  return onOpenChange
}

describe("SpaceMergeDialog while a merge runs", () => {
  afterEach(cleanup)

  it("stays open while the request may still answer", () => {
    state.queued = false
    open()
    expect(screen.queryByTestId("space-merge-queued")).toBeNull()
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
  })

  it("says a queued merge goes on by itself and lets the person leave", () => {
    state.queued = true
    const onOpenChange = open()
    expect(screen.getByTestId("space-merge-queued").textContent).toContain(
      "several minutes"
    )
    const footerClose = screen
      .getAllByRole("button", { name: "Close" })
      .find((button) => button.textContent?.trim() === "Close")!
    fireEvent.click(footerClose)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
