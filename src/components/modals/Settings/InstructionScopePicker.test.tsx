import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { InstructionScopePicker } from "./InstructionScopePicker"
import type { InstructionScopeOption } from "./instructionScopes"

const option = (id: string) =>
  ({ id, name: `Agent ${id}`, type: "agent" }) as InstructionScopeOption

const setup = () => {
  const [options, setOptions] = createSignal(["a", "b", "c"].map(option))
  const [disabled, setDisabled] = createSignal(false)
  const onChange = vi.fn()
  render(() => (
    <InstructionScopePicker
      id="picker"
      labelId="label"
      value="a"
      options={options()}
      disabled={disabled()}
      onChange={onChange}
    />
  ))
  const trigger = document.getElementById("picker")!
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  fireEvent.click(trigger)
  flush()
  return { setOptions, setDisabled, onChange }
}

it("keeps a real row active when the list shrinks while open", () => {
  const { setOptions, onChange } = setup()
  const input = screen.getByRole("combobox")
  fireEvent.keyDown(input, { key: "ArrowUp" })
  flush()
  setOptions([option("a"), option("b")])
  flush()

  const active = document.getElementById(
    input.getAttribute("aria-activedescendant")!
  )
  expect(active?.dataset.scopeId).toBe("b")
  fireEvent.keyDown(input, { key: "Enter" })
  expect(onChange).toHaveBeenCalledWith("b")
})

it("closes when it becomes disabled", async () => {
  const { setDisabled } = setup()
  expect(screen.getByRole("combobox")).toBeTruthy()
  setDisabled(true)
  flush()
  await vi.waitFor(() => expect(screen.queryByRole("combobox")).toBeNull())
})
