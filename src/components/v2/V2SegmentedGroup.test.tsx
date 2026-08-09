import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import V2SegmentedGroup from "./V2SegmentedGroup"

describe("V2SegmentedGroup", () => {
  it("renders a width-safe labeled button group", () => {
    render(() => (
      <V2SegmentedGroup label="Life or Work" compact>
        <button type="button">Life</button>
        <button type="button">Work</button>
      </V2SegmentedGroup>
    ))

    const group = screen.getByRole("group", { name: "Life or Work" })
    expect(group).toHaveClass("v2-segmented-group", "is-compact")
    expect(screen.getAllByRole("button")).toHaveLength(2)
  })

  it("preserves navigation semantics for destination choices", () => {
    render(() => (
      <V2SegmentedGroup as="nav" label="Friends views">
        <button type="button">Friends</button>
        <button type="button">For You</button>
      </V2SegmentedGroup>
    ))

    expect(
      screen.getByRole("navigation", { name: "Friends views" })
    ).toHaveClass("v2-segmented-group")
  })
})
