import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { flush } from "solid-js"
import CatalogCategoryPicker from "./CatalogCategoryPicker"
import { createHotkey } from "@/lib/hotkeys"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
afterEach(cleanup)
describe("full catalog category picker", () => {
  it("wraps long category names beside the selected checkmark", async () => {
    render(() => (
      <CatalogCategoryPicker
        value="communication"
        options={[{ value: "communication", label: "Communication" }]}
        onChange={vi.fn()}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /App category/ }))
    const option = await screen.findByRole("button", {
      name: "Communication",
      pressed: true,
    })
    expect(option.querySelector("span")).toHaveClass("min-w-0", "wrap-anywhere")
    expect(option.querySelector("svg")).toHaveClass("shrink-0")
  })

  it("prevents held Enter from reopening the category picker", async () => {
    render(() => (
      <CatalogCategoryPicker
        value=""
        options={[{ value: "sales", label: "Sales" }]}
        onChange={vi.fn()}
      />
    ))
    const trigger = screen.getByRole("button", { name: /App category/ })
    fireEvent.click(trigger)
    const option = await screen.findByRole("button", { name: "Sales" })
    option.focus()
    fireEvent.click(option)
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(
      false
    )
    expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true)
  })

  it.each([
    { key: "ArrowDown", isComposing: true },
    { key: "ArrowUp", keyCode: 229 },
  ])("keeps focus in search during composition ($key)", async (init) => {
    const change = vi.fn()
    render(() => (
      <CatalogCategoryPicker
        value=""
        options={[
          { value: "", label: "All categories" },
          { value: "sales", label: "Sales" },
        ]}
        onChange={change}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /App category/ }))
    const search = await screen.findByRole("searchbox", {
      name: "Find category",
    })
    await waitFor(() => expect(search).toHaveFocus())
    fireEvent.input(search, { target: { value: "Sal" } })
    flush()
    const composing = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    })
    fireEvent(search, composing)
    expect.soft(composing.defaultPrevented).toBe(false)
    expect.soft(search).toHaveFocus()
    expect(change).not.toHaveBeenCalled()
    fireEvent.keyDown(search, { key: init.key })
    expect(screen.getByRole("button", { name: "Sales" })).toHaveFocus()
  })

  it("leaves modified arrows to text selection and shortcuts", async () => {
    const change = vi.fn()
    render(() => (
      <CatalogCategoryPicker
        value=""
        options={[
          { value: "", label: "All categories" },
          { value: "sales", label: "Sales" },
        ]}
        onChange={change}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /App category/ }))
    const search = await screen.findByRole("searchbox", {
      name: "Find category",
    })
    await waitFor(() => expect(search).toHaveFocus())
    fireEvent.input(search, { target: { value: "Sal" } })
    flush()
    expect
      .soft(fireEvent.keyDown(search, { key: "ArrowUp", shiftKey: true }))
      .toBe(true)
    expect.soft(search).toHaveFocus()
    fireEvent.input(search, { target: { value: "" } })
    flush()
    fireEvent.keyDown(search, { key: "ArrowDown" })
    const first = screen.getByRole("button", { name: "All categories" })
    expect(first).toHaveFocus()
    expect
      .soft(fireEvent.keyDown(first, { key: "ArrowDown", metaKey: true }))
      .toBe(true)
    expect.soft(first).toHaveFocus()
    fireEvent.keyDown(first, { key: "ArrowDown" })
    expect(screen.getByRole("button", { name: "Sales" })).toHaveFocus()
    expect(change).not.toHaveBeenCalled()
  })

  it("lets the IME cancel before Escape closes the picker, including after reopening", async () => {
    const change = vi.fn()
    render(() => (
      <CatalogCategoryPicker
        value=""
        options={[{ value: "", label: "All categories" }]}
        onChange={change}
      />
    ))
    const trigger = screen.getByRole("button", { name: /App category/ })
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.click(trigger)
      const search = await screen.findByRole("searchbox", {
        name: "Find category",
      })
      await waitFor(() => expect(search).toHaveFocus())
      fireEvent.input(search, { target: { value: "unmatched" } })
      flush()
      const composing = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
        ...init,
      })
      search.dispatchEvent(composing)
      flush()
      expect.soft(composing.defaultPrevented).toBe(false)
      expect.soft(search).toHaveFocus()
      expect(screen.getByRole("status")).toHaveTextContent(
        "No categories match"
      )
      fireEvent.keyDown(search, { key: "Escape" })
      await waitFor(() => expect(trigger).toHaveFocus())
      await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull())
    }
    expect(change).not.toHaveBeenCalled()
  })

  it("searches every canonical category and returns focus after choosing one", async () => {
    const change = vi.fn()
    const options = [
      { value: "", label: "All categories" },
      ...Array.from({ length: 100 }, (_, index) => ({
        value: `category_${index}`,
        label: `Category ${index}`,
      })),
      { value: "sales&crm", label: "Sales & CRM" },
    ]
    const routeEscape = vi.fn()
    render(() => {
      // The settings route registers this before lazy content/popover listeners.
      createHotkey(
        "Escape",
        (event) => {
          if (!event.defaultPrevented && !hasActiveModalRoot()) {
            event.preventDefault()
            routeEscape()
          }
        },
        { ignoreInputs: false, preventDefault: false, stopPropagation: false }
      )
      return (
        <CatalogCategoryPicker value="" options={options} onChange={change} />
      )
    })
    const trigger = screen.getByRole("button", {
      name: "App category: All categories",
    })
    trigger.focus()
    fireEvent.click(trigger)
    const search = await screen.findByRole("searchbox", {
      name: "Find category",
    })
    await waitFor(() => expect(search).toHaveFocus())
    expect(
      screen.getAllByRole("button", { name: /^Category \d+$/ })
    ).toHaveLength(100)
    const status = screen.getByRole("status")
    expect(status).toHaveTextContent("Matching categories: 102")
    fireEvent.input(search, { target: { value: "no such category" } })
    flush()
    expect(status).toHaveTextContent("No categories match. Try another word.")
    fireEvent.input(search, { target: { value: "Sales" } })
    flush()
    expect(screen.getByRole("status")).toBe(status)
    expect(status).toHaveTextContent("Matching categories: 1")
    fireEvent.keyDown(search, { key: "ArrowDown" })
    const choice = screen.getByRole("button", { name: "Sales & CRM" })
    expect(choice).toHaveFocus()
    fireEvent.click(choice)
    expect(change).toHaveBeenCalledWith("sales&crm")
    await waitFor(() => expect(trigger).toHaveFocus())
    fireEvent.click(trigger)
    expect(
      await screen.findByRole("searchbox", { name: "Find category" })
    ).toHaveValue("")
    fireEvent.keyDown(
      screen.getByRole("searchbox", { name: "Find category" }),
      { key: "Escape" }
    )
    expect(routeEscape).not.toHaveBeenCalled()
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
