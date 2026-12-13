import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { SpaceAdoption } from "./SpaceAdoption"

const query = vi.hoisted(() => ({
  isSuccess: true,
  isError: false,
  isRefetchError: false,
  data: {
    currentSubscribers: 3,
    activity: [],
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
  it("keeps recorded activity even after everyone leaves", () => {
    const original = query.data
    try {
      Object.assign(query, {
        data: {
          currentSubscribers: 0,
          series: [],
          activity: [
            {
              date: "2026-05-06",
              reached: 2,
              agents: 1,
              joined: 0,
              departed: 2,
              searches: 4,
              fetches: 2,
            },
            {
              date: "2026-05-05",
              reached: 1,
              agents: 1,
              joined: 2,
              departed: 0,
              searches: 3,
              fetches: 1,
            },
          ],
        },
      })
      render(() => <SpaceAdoption url="/metrics" />)
      expect(screen.getByText("Searches").nextElementSibling?.textContent).toBe(
        "7"
      )
      expect(
        screen.getByText("Full fetches").nextElementSibling?.textContent
      ).toBe("3")
      expect(screen.getByText("No active subscriptions yet.")).toBeTruthy()
      expect(
        Array.from(
          screen.getAllByRole("row")[1].children,
          (cell) => cell.textContent
        )
      ).toEqual(["2026-05-06", "2", "1", "0", "2"])
    } finally {
      query.data = original
    }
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
