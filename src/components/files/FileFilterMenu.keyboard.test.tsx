import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

type AgentOption = { id: string; label: string; kind: "agent" | "chat-app" }

const [sort, selectSort] = createSignal("date")
const [agentOptions, setAgentOptions] = createSignal<AgentOption[]>([])

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    agentOptions,
    agentFilter: () => null,
    agentFilterLabel: () => "All agents",
    selectAgentFilter: vi.fn(),
    sourceFilter: () => "all",
    selectSourceFilter: vi.fn(),
    typeFilter: () => new Set<string>(),
    toggleTypeFilter: vi.fn(),
    sort,
    selectSort,
    driveAvailable: () => false,
  }),
}))

import { FileFilterMenu } from "./FileDirectoryControls"

afterEach(() => {
  cleanup()
  setAgentOptions([])
  selectSort("date")
})

async function openMenu() {
  const view = render(() => <FileFilterMenu />)
  const trigger = view.getByRole("button", { name: /Filter and sort files\./ })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = await screen.findByRole("dialog", {
    name: "Filter and sort files",
  })
  return { view, trigger, dialog }
}

describe("FileFilterMenu keyboard access", () => {
  it("moves focus into the named panel and returns it to the trigger on Escape", async () => {
    const { trigger, dialog } = await openMenu()

    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    )

    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" })
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it("keeps one sort tab stop and moves focus with selection", async () => {
    await openMenu()
    const group = screen.getByRole("radiogroup", { name: "Sort files" })
    const radios = within(group).getAllByRole("radio")
    const checked = () => within(group).getByRole("radio", { checked: true })
    checked().focus()
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1])
    for (const [key, name] of [
      ["ArrowDown", "Size"],
      ["ArrowRight", "A–Z"],
      ["ArrowLeft", "Size"],
      ["ArrowUp", "Date"],
      ["Home", "A–Z"],
      ["End", "Size"],
    ]) {
      fireEvent.keyDown(checked(), { key })
      flush()
      expect(checked()).toHaveAccessibleName(name)
      expect(checked()).toHaveFocus()
      expect(radios.filter((radio) => radio.tabIndex === 0)).toEqual([
        checked(),
      ])
    }
  })

  it("leaves modified and composing sort keys alone", async () => {
    await openMenu()
    const date = screen.getByRole("radio", { name: "Date" })
    date.focus()
    for (const options of [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      fireEvent.keyDown(date, { key: "ArrowRight", ...options })
      flush()
      expect(date).toHaveFocus()
      expect(date).toBeChecked()
    }
  })

  it("hides the Agents group label when no chat apps are listed", async () => {
    setAgentOptions([{ id: "agent-1", label: "Research", kind: "agent" }])
    const { dialog } = await openMenu()

    expect(
      dialog.querySelectorAll(".file-filter-agent-group-label")
    ).toHaveLength(0)
  })

  it("labels the Agents and Chat apps groups when both are listed", async () => {
    setAgentOptions([
      { id: "agent-1", label: "Research", kind: "agent" },
      { id: "slack", label: "Slack", kind: "chat-app" },
    ])
    const { dialog } = await openMenu()

    expect(
      [...dialog.querySelectorAll(".file-filter-agent-group-label")].map(
        (label) => label.textContent
      )
    ).toEqual(["Agents", "Chat apps"])
  })
})
