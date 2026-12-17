import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

type AgentOption = { id: string; label: string; kind: "agent" | "chat-app" }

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
    sort: () => "date",
    selectSort: vi.fn(),
    driveAvailable: () => false,
  }),
}))

import { FileFilterMenu } from "./FileDirectoryControls"

afterEach(() => {
  cleanup()
  setAgentOptions([])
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
