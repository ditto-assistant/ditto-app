/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { Button } from "./button"

describe("Button", () => {
  afterEach(() => cleanup())

  it("identifies icon buttons explicitly without inferring from their children", () => {
    render(() => (
      <div>
        <Button>Continue</Button>
        <Button size="icon" aria-label="Open menu">
          <svg aria-hidden="true" />
        </Button>
      </div>
    ))

    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute(
      "data-button-size",
      "default"
    )
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
      "data-button-size",
      "icon"
    )
  })
})
