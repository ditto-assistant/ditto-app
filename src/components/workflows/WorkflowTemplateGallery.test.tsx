/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WorkflowTemplateGallery } from "./WorkflowTemplateGallery"

const state = vi.hoisted(() => ({ fail: false }))

vi.mock("@/hooks/useWorkflowTemplates", async () => {
  const { WorkflowTemplatesResponseSchema } =
    await import("@/api/workflowTemplates")
  const data = WorkflowTemplatesResponseSchema.parse(
    (await import("@/simulator/fixtures/workflowTemplates.json")).default
  )
  return {
    useWorkflowTemplates: () =>
      state.fail
        ? { isSuccess: false, isError: true, data: undefined }
        : { isSuccess: true, isError: false, data },
  }
})
vi.mock("./ConnectAppButton", () => ({
  ConnectAppButton: (props: { requirement: { app: string } }) => (
    <button type="button">Connect {props.requirement.app}</button>
  ),
}))

const renderGallery = (onPick = vi.fn()) => {
  render(() => <WorkflowTemplateGallery onPick={onPick} />)
  return onPick
}
const cards = () =>
  screen
    .queryAllByTestId("workflow-starter")
    .map((el) => el.getAttribute("data-template"))

afterEach(() => {
  cleanup()
  state.fail = false
})

describe("WorkflowTemplateGallery", () => {
  it("opens on a handful of everyday starters, each saying what you get and when", async () => {
    renderGallery()
    const meal = await screen.findByRole("button", { name: /Weekly meal plan/ })
    expect(cards().length).toBeLessThanOrEqual(6)
    expect(cards()).toContain("follow-up-tracker")
    expect(meal).toHaveTextContent("A week of dinners and one shopping list")
    expect(meal).toHaveTextContent("Weekly on Sun at 10:00 AM")
    expect(screen.getByRole("button", { name: "Popular" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("shows the other kinds of job one tap away, developers last", async () => {
    renderGallery()
    await screen.findByRole("button", { name: /Weekly meal plan/ })
    const groups = within(
      screen.getByRole("group", { name: "Kinds of workflow" })
    )
      .getAllByRole("button")
      .map((b) => b.textContent)
    expect(groups[0]).toBe("Popular")
    expect(groups[1]).toBe("Everyday")
    expect(groups.at(-1)).toBe("For developers")

    fireEvent.click(screen.getByRole("button", { name: "Money" }))
    expect(cards()).toEqual([
      "bills-and-subscriptions",
      "price-watch",
      "spreadsheet-digest",
    ])
  })

  it("searches across every kind, and says so when nothing matches", async () => {
    renderGallery()
    await screen.findByRole("button", { name: /Weekly meal plan/ })
    const search = screen.getByRole("searchbox", {
      name: "Search ready-made workflows",
    })
    fireEvent.input(search, { target: { value: "customer" } })
    expect(cards()).toContain("customer-emails")
    // The groups step back while a search is typed.
    expect(
      screen.queryByRole("group", { name: "Kinds of workflow" })
    ).toBeNull()

    fireEvent.input(search, { target: { value: "zzzz" } })
    expect(cards()).toEqual([])
    expect(screen.getByRole("status")).toHaveTextContent(
      /Nothing ready-made matches "zzzz"/
    )
  })

  it("hands the picked template to the caller", async () => {
    const onPick = renderGallery()
    fireEvent.click(
      await screen.findByRole("button", { name: /Weekly meal plan/ })
    )
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0][0]).toMatchObject({ id: "weekly-meal-plan" })
  })

  it("offers Connect beside a template that needs an app, without nesting it in the card", async () => {
    renderGallery()
    await screen.findByRole("button", { name: /Weekly meal plan/ })
    fireEvent.click(screen.getByRole("button", { name: "Small business" }))
    const card = screen
      .getAllByTestId("workflow-starter")
      .find((el) => el.getAttribute("data-template") === "customer-emails")
    expect(card).toBeTruthy()
    const connect = within(card as HTMLElement).getByRole("button", {
      name: "Connect Gmail",
    })
    expect(
      connect.closest("button")?.parentElement?.closest("button")
    ).toBeNull()
  })

  it("says so when the catalog can't load, and leaves describing it open", async () => {
    state.fail = true
    renderGallery()
    expect(await screen.findByRole("status")).toHaveTextContent(/couldn't load/)
    expect(cards()).toEqual([])
  })
})
