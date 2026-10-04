import { readFileSync } from "node:fs"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AppToaster,
  labelToastCloseButtons,
  TOAST_CLASS,
  TOAST_CLOSE_BUTTON_CLASS,
} from "./AppToaster"

vi.mock("sonner-solid", () => ({
  Toaster: (props: {
    toastOptions?: { classNames?: { toast?: string; closeButton?: string } }
  }) => (
    <li
      data-sonner-toast
      data-testid="toast"
      class={props.toastOptions?.classNames?.toast}
    >
      <button
        data-close-button
        class={props.toastOptions?.classNames?.closeButton}
      >
        <svg aria-hidden="true" />
      </button>
    </li>
  ),
}))

describe("AppToaster", () => {
  afterEach(cleanup)

  it("names the shared close control and applies its target class", async () => {
    render(() => <AppToaster offset={50} />)

    const closeButton = await screen.findByRole("button", {
      name: "Dismiss",
    })

    expect(closeButton).toHaveClass(TOAST_CLOSE_BUTTON_CLASS)
  })

  it("names close controls added by later toasts", async () => {
    const { container } = render(() => <AppToaster offset={50} />)
    const closeButton = document.createElement("button")
    closeButton.setAttribute("data-close-button", "")
    container.querySelector(".contents")!.append(closeButton)

    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(2)
    })
  })

  it("preserves a future upstream accessible name", () => {
    const root = document.createElement("div")
    root.innerHTML =
      '<button data-close-button aria-label="Close toast"></button>'

    labelToastCloseButtons(root, "Dismiss")

    expect(root.querySelector("button")).toHaveAccessibleName("Close toast")
  })

  it("keeps the mobile close target at least 44 by 44 pixels", () => {
    const globalStyles = readFileSync("src/styles/global.css", "utf8")

    expect(globalStyles).toMatch(
      /\.ditto-toast-close-button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s
    )
  })

  it("stacks a toast's buttons under its text at phone width", () => {
    render(() => <AppToaster offset={50} />)
    expect(screen.getByTestId("toast")).toHaveClass(TOAST_CLASS)

    const globalStyles = readFileSync("src/styles/global.css", "utf8")
    const phone = globalStyles.match(
      /@media \(max-width: 480px\) \{([\s\S]*?)\n\}/
    )?.[1]
    expect(phone).toBeDefined()
    // The toast wraps, the text takes the full first row...
    expect(phone).toMatch(/\.ditto-toast \{[^}]*flex-wrap:\s*wrap;/)
    expect(phone).toMatch(
      /\.ditto-toast \[data-content\] \{[^}]*flex:\s*1 1 calc\(100% - 40px\);/
    )
    // ...and the buttons share the row beneath it as 44px targets.
    expect(phone).toMatch(
      /\.ditto-toast \[data-button\] \{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*44px;/
    )
  })
})
