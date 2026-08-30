import { readFileSync } from "node:fs"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AppToaster,
  labelToastCloseButtons,
  TOAST_CLOSE_BUTTON_CLASS,
} from "./AppToaster"

vi.mock("sonner-solid", () => ({
  Toaster: (props: {
    toastOptions?: { classNames?: { closeButton?: string } }
  }) => (
    <button
      data-close-button
      class={props.toastOptions?.classNames?.closeButton}
    >
      <svg aria-hidden="true" />
    </button>
  ),
}))

describe("AppToaster", () => {
  afterEach(cleanup)

  it("names the shared close control and applies its target class", async () => {
    render(() => <AppToaster offset={50} />)

    const closeButton = await screen.findByRole("button", {
      name: "Dismiss notification",
    })

    expect(closeButton).toHaveClass(TOAST_CLOSE_BUTTON_CLASS)
  })

  it("names close controls added by later toasts", async () => {
    const { container } = render(() => <AppToaster offset={50} />)
    const closeButton = document.createElement("button")
    closeButton.setAttribute("data-close-button", "")
    container.querySelector(".contents")!.append(closeButton)

    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: "Dismiss notification" })
      ).toHaveLength(2)
    })
  })

  it("preserves a future upstream accessible name", () => {
    const root = document.createElement("div")
    root.innerHTML =
      '<button data-close-button aria-label="Close toast"></button>'

    labelToastCloseButtons(root, "Dismiss notification")

    expect(root.querySelector("button")).toHaveAccessibleName("Close toast")
  })

  it("keeps the mobile close target at least 44 by 44 pixels", () => {
    const globalStyles = readFileSync("src/styles/global.css", "utf8")

    expect(globalStyles).toMatch(
      /\.ditto-toast-close-button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s
    )
  })
})
