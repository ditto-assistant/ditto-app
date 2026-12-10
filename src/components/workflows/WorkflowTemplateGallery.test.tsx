import { flush } from "solid-js"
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

const state = vi.hoisted(() => ({
  fail: false,
  // Set by the mock: drops a category's templates from the catalog, as a
  // refetch can (an app disconnected, a template withdrawn).
  drop: (_category: string | null) => {},
  // Serve only the developer templates.
  developersOnly: false,
}))

vi.mock("@/hooks/useWorkflowTemplates", async () => {
  const { createSignal } = await import("solid-js")
  const { WorkflowTemplatesResponseSchema } =
    await import("@/api/workflowTemplates")
  const data = WorkflowTemplatesResponseSchema.parse(
    (await import("@/simulator/fixtures/workflowTemplates.json")).default
  )
  const [dropped, setDropped] = createSignal<string | null>(null)
  state.drop = setDropped
  flush()

  return {
    useWorkflowTemplates: () =>
      state.fail
        ? { isSuccess: false, isError: true, data: undefined }
        : {
            isSuccess: true,
            isError: false,
            get data() {
              if (state.developersOnly)
                return {
                  ...data,
                  templates: data.templates.filter(
                    (t) => t.category === "For developers"
                  ),
                }
              const gone = dropped()
              return gone
                ? {
                    ...data,
                    templates: data.templates.filter(
                      (t) => t.category !== gone
                    ),
                  }
                : data
            },
          },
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
  flush()
  state.fail = false
  state.developersOnly = false
  state.drop(null)
  flush()
})

describe("WorkflowTemplateGallery", () => {
  it("opens on a handful of everyday starters, each saying what you get and when", async () => {
    renderGallery()
    const meal = await screen.findByRole("button", { name: /Weekly meal plan/ })

    flush()
    expect(cards().length).toBeLessThanOrEqual(6)

    flush()
    expect(cards()).toContain("follow-up-tracker")

    flush()
    expect(meal).toHaveTextContent("A week of dinners and one shopping list")

    flush()
    expect(meal).toHaveTextContent("Weekly on Sun at 10:00 AM")

    flush()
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

    flush()
    expect(groups[0]).toBe("Popular")

    flush()
    expect(groups[1]).toBe("Everyday")

    flush()
    expect(groups.at(-1)).toBe("For developers")

    fireEvent.click(screen.getByRole("button", { name: "Money" }))
    flush()

    flush()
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
    flush()

    flush()
    expect(cards()).toContain("customer-emails")
    // The groups step back while a search is typed.

    flush()
    expect(
      screen.queryByRole("group", { name: "Kinds of workflow" })
    ).toBeNull()

    fireEvent.input(search, { target: { value: "zzzz" } })
    flush()

    flush()
    expect(cards()).toEqual([])

    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      /Nothing ready-made matches "zzzz"/
    )
  })

  it("says so when the group being looked at empties", async () => {
    renderGallery()

    fireEvent.click(await screen.findByRole("button", { name: "Money" }))
    flush()

    flush()
    expect(cards().length).toBeGreaterThan(0)
    // The catalog refetches without that group's templates.
    state.drop("Money")
    flush()

    flush()
    expect(cards()).toEqual([])

    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing ready-made in this group yet."
    )
  })

  it("opens on the first kind when there is nothing to lead with", async () => {
    state.developersOnly = true
    renderGallery()

    const first = await screen.findByRole("button", { name: "For developers" })

    flush()
    expect(first).toHaveAttribute("aria-pressed", "true")

    flush()
    expect(screen.queryByRole("button", { name: "Popular" })).toBeNull()

    flush()
    expect(cards().length).toBeGreaterThan(0)
  })

  it("fades the kinds row at whichever edge has more kinds past it", async () => {
    renderGallery()
    const strip = await screen.findByRole("group", {
      name: "Kinds of workflow",
    })
    // jsdom has no layout: give the row more chips than room.
    Object.defineProperty(strip, "scrollWidth", { value: 1000 })
    Object.defineProperty(strip, "clientWidth", { value: 400 })

    fireEvent.scroll(strip)
    flush()
    expect(strip.hasAttribute("data-fade-end")).toBe(true)
    expect(strip.hasAttribute("data-fade-start")).toBe(false)

    strip.scrollLeft = 300
    fireEvent.scroll(strip)
    flush()
    expect(strip.hasAttribute("data-fade-start")).toBe(true)
    expect(strip.hasAttribute("data-fade-end")).toBe(true)

    strip.scrollLeft = 600
    fireEvent.scroll(strip)
    flush()
    expect(strip.hasAttribute("data-fade-start")).toBe(true)
    expect(strip.hasAttribute("data-fade-end")).toBe(false)
  })

  it("hands the picked template to the caller", async () => {
    const onPick = renderGallery()

    fireEvent.click(
      await screen.findByRole("button", { name: /Weekly meal plan/ })
    )
    flush()

    flush()
    expect(onPick).toHaveBeenCalledTimes(1)

    flush()
    expect(onPick.mock.calls[0][0]).toMatchObject({ id: "weekly-meal-plan" })
  })

  it("offers Connect beside a template that needs an app, without nesting it in the card", async () => {
    renderGallery()
    await screen.findByRole("button", { name: /Weekly meal plan/ })

    fireEvent.click(screen.getByRole("button", { name: "Small business" }))
    flush()

    const card = screen
      .getAllByTestId("workflow-starter")
      .find((el) => el.getAttribute("data-template") === "customer-emails")

    flush()
    expect(card).toBeTruthy()
    const connect = within(card as HTMLElement).getByRole("button", {
      name: "Connect Gmail",
    })

    flush()
    expect(
      connect.closest("button")?.parentElement?.closest("button")
    ).toBeNull()
  })

  it("says so when the catalog can't load, and leaves describing it open", async () => {
    state.fail = true
    renderGallery()

    flush()
    expect(await screen.findByRole("status")).toHaveTextContent(/couldn't load/)

    flush()
    expect(cards()).toEqual([])
    // A search typed now has no catalog to look in: it is not "no match".

    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search ready-made workflows" }),
      { target: { value: "meal" } }
    )
    flush()

    flush()
    expect(screen.queryByText(/Nothing ready-made matches/)).toBeNull()
  })
})
