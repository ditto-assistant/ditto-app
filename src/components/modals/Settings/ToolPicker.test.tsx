/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createStore, reconcile } from "solid-js/store"
import { afterEach, expect, it, vi } from "vitest"
import ToolPicker from "./ToolPicker"
import type { MCPTool } from "@/api/mcpTools"
afterEach(cleanup)
it("keeps filtered group and focused tool identity when settled metadata updates", () => {
  const tool = (name: string, description = "search files"): MCPTool => ({
    name,
    title: name,
    description,
    group: "files",
    kind: "tool",
  })
  const [records, setRecords] = createStore({
    tools: [tool("read_file"), tool("write_file")],
  })
  render(() => (
    <ToolPicker
      tools={records.tools}
      selected={() => false}
      onToggle={vi.fn()}
    />
  ))
  fireEvent.input(screen.getByLabelText("Search tools"), {
    target: { value: "search" },
  })
  const button = screen.getByRole("button", { name: "read_file" })
  const group = button.parentElement?.parentElement
  button.focus()
  setRecords(
    "tools",
    reconcile([tool("write_file"), tool("read_file", "search updated files")], {
      key: "name",
    })
  )
  expect(screen.getByRole("button", { name: "read_file" })).toBe(button)
  expect(button.parentElement?.parentElement).toBe(group)
  expect(button).toHaveAttribute("title", "search updated files")
  expect(document.activeElement).toBe(button)
  expect(screen.getByLabelText("Search tools")).toHaveValue("search")
  setRecords("tools", [])
  expect(button.isConnected).toBe(false)
})
