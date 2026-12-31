import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import InsightScopeControls from "./InsightScopeControls"

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    subjects: () => [
      { id: "a", subjectText: "Travel" },
      { id: "b", subjectText: "Cooking" },
      { id: "c", subjectText: "Art" },
    ],
    error: () => null,
    isLoading: () => false,
    hasNextPage: () => false,
  }),
}))

afterEach(cleanup)

const button = (name: string) => screen.getByRole("button", { name })
const topic = (name: string) => screen.getByRole("menuitemcheckbox", { name })

async function openTopics() {
  render(() => <InsightScopeControls generating={false} onGenerate={vi.fn()} />)
  const trigger = button("All topics")
  await fireEvent.click(trigger)
  await screen.findByRole("menuitemcheckbox", { name: "Travel" })
  return trigger
}

async function activate(name: string) {
  const control = button(name)
  control.focus()
  await fireEvent.click(control, { detail: 0 })
}

it("blocks repeated Enter on a topic without blocking composition or fresh presses", async () => {
  await openTopics()
  const row = topic("Travel")
  row.focus()
  const held = { key: "Enter", repeat: true }
  expect(fireEvent.keyDown(row, held)).toBe(false)
  expect(fireEvent.keyDown(row, { ...held, keyCode: 229 })).toBe(true)
  fireEvent.keyUp(row, { key: "Enter" })
  expect(fireEvent.keyDown(row, { key: "Enter" })).toBe(true)
})

it("moves focus to the next chip, previous chip, then topic trigger", async () => {
  const trigger = await openTopics()
  for (const name of ["Travel", "Cooking", "Art"]) {
    await fireEvent.click(topic(name))
  }
  await fireEvent.click(trigger)
  await activate("Remove Cooking")
  await waitFor(() => expect(button("Remove Art")).toHaveFocus())
  await activate("Remove Art")
  await waitFor(() => expect(button("Remove Travel")).toHaveFocus())
  await activate("Remove Travel")
  await waitFor(() => expect(button("All topics")).toHaveFocus())
})

it("returns focus to the timeframe after a keyboard reset", async () => {
  const trigger = await openTopics()
  await fireEvent.click(topic("Travel"))
  await fireEvent.click(trigger)
  await activate("Reset")
  await waitFor(() => expect(button("All time")).toHaveFocus())
  expect(button("All topics")).toBeVisible()
})

it("returns focus to the topic filter after clearing the selection", async () => {
  await openTopics()
  await fireEvent.click(topic("Travel"))
  await activate("Clear")
  await waitFor(() =>
    expect(screen.getByLabelText("Filter topics")).toHaveFocus()
  )
  expect(topic("Travel")).toHaveAttribute("aria-checked", "false")
})
