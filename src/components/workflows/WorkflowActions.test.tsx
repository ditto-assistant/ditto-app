import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import {
  ActionRow,
  BackAction,
  DeleteAction,
  PrimaryAction,
  SecondaryAction,
  TextAction,
} from "./WorkflowActions"

describe("workflow actions", () => {
  it("has one filled style, one quiet style and one link style", () => {
    render(() => (
      <ActionRow data-testid="row">
        <PrimaryAction>Create workflow</PrimaryAction>
        <SecondaryAction>Cancel</SecondaryAction>
        <TextAction>Edit</TextAction>
      </ActionRow>
    ))
    const primary = screen.getByRole("button", { name: "Create workflow" })
    const secondary = screen.getByRole("button", { name: "Cancel" })
    const link = screen.getByRole("button", { name: "Edit" })
    expect(primary).toHaveClass("bg-primary")
    // Quiet: no fill and no border.
    expect(secondary).not.toHaveClass("bg-primary")
    expect(secondary).not.toHaveClass("border")
    // Card actions share a height (44px on a phone) and a 14px label that
    // survives the shell's font reset.
    for (const button of [primary, secondary])
      expect(button).toHaveClass("min-h-11", "md:min-h-8", "text-sm!")
    // A text action is a 14px underlined link whose line never grows.
    expect(link).toHaveClass("underline", "text-sm!", "min-h-0!")
    expect(link).toHaveAttribute("type", "button")
    // Primary, then secondary, then text actions.
    expect(
      Array.from(screen.getByTestId("row").children).map((el) => el.textContent)
    ).toEqual(["Create workflow", "Cancel", "Edit"])
  })

  it("a disclosure keeps its label's size and turns its chevron when open", () => {
    const [open, setOpen] = createSignal(false)
    render(() => (
      <TextAction
        disclosure
        open={open()}
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        Show code
      </TextAction>
    ))
    const toggle = screen.getByRole("button", { name: "Show code" })
    const chevron = toggle.querySelector("svg")
    expect(chevron).toHaveAttribute("aria-hidden", "true")
    expect(chevron).not.toHaveClass("rotate-180")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle.querySelector("svg")).toHaveClass("rotate-180")
  })

  it("deleting is never filled: a trash icon, alone or beside its label", () => {
    const onClick = vi.fn()
    render(() => (
      <>
        <DeleteAction aria-label="Delete workflow" onClick={onClick} />
        <DeleteAction>Remove “Topic”</DeleteAction>
      </>
    ))
    const icon = screen.getByRole("button", { name: "Delete workflow" })
    const labelled = screen.getByRole("button", { name: "Remove “Topic”" })
    for (const button of [icon, labelled]) {
      expect(button).not.toHaveClass("bg-primary")
      expect(button).not.toHaveClass("bg-destructive")
      expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
    }
    fireEvent.click(icon)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it("the way back is a button with its arrow hidden from the name", () => {
    render(() => <BackAction>Back to workflows</BackAction>)
    const back = screen.getByRole("button", { name: "Back to workflows" })
    expect(back).toHaveClass("min-h-11", "md:min-h-8")
    expect(back.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  })
})
