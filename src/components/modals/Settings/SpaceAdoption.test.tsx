import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { SpaceAdoption } from "./SpaceAdoption"

const query = vi.hoisted(() => ({
  isSuccess: true,
  isError: false,
  isRefetchError: false,
  data: {
    currentSubscribers: 3,
    series: [
      { date: "2026-04-30", new: 1, agents: 0 },
      { date: "2026-05-04", new: 2, agents: 1 },
    ],
  },
}))
vi.mock("@/hooks/useCompanies", () => ({ useSpaceMetrics: () => query }))

describe("Space adoption", () => {
  it("shows exact UTC dates newest first, with no invented gap days", () => {
    render(() => <SpaceAdoption url="/metrics" />)
    expect(
      screen.getByText("Active subscriptions").nextElementSibling?.textContent
    ).toBe("3")
    const rows = screen.getAllByRole("row")
    expect(rows).toHaveLength(3)
    expect(Array.from(rows[1].children, (cell) => cell.textContent)).toEqual([
      "2026-05-04",
      "1",
      "1",
      "2",
    ])
    expect(rows[2].textContent).toContain("2026-04-30")
  })
  it("hides cached counts on lost access", () => {
    query.isRefetchError = true
    try {
      render(() => <SpaceAdoption url="/metrics" />)
      expect(screen.queryByRole("table")).toBeNull()
      expect(
        screen.getByText("Could not load subscription counts.")
      ).toBeTruthy()
    } finally {
      query.isRefetchError = false
    }
  })
})
