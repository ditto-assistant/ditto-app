import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { V2Icon } from "./V2Brand"

describe("V2Icon", () => {
  it("renders the pattern-demo square-dot more icon", () => {
    render(() => <V2Icon name="more" label="More actions" />)

    const icon = screen.getByRole("img", { name: "More actions" })

    expect(icon).toHaveClass("v2-icon")
    expect(icon.querySelectorAll(".di-dot")).toHaveLength(3)
  })

  it("renders the pattern-demo upward send arrow", () => {
    render(() => <V2Icon name="send" label="Send" />)

    expect(
      screen.getByRole("img", { name: "Send" }).querySelector("path")
    ).toHaveAttribute("d", "M12 19.25 V5.6 M6.4 11.2 L12 5.6 L17.6 11.2")
  })
})
