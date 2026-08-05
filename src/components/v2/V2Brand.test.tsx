import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { Mic, PhoneCall, Plus, Search } from "./V2AppIcons"
import { V2Icon } from "./V2Brand"

describe("V2Icon", () => {
  it("renders rounded utility geometry without loading a second icon pack", () => {
    render(() => <V2Icon name="more" label="More actions" />)

    const icon = screen.getByRole("img", { name: "More actions" })

    expect(icon).toHaveClass("v2-icon")
    expect(icon).toHaveAttribute("data-v2-utility-icon", "more")
    expect(icon).not.toHaveClass("lucide")
    expect(icon.querySelectorAll("circle")).toHaveLength(3)
  })

  it("renders the send arrow in the rounded utility family", () => {
    render(() => <V2Icon name="send" label="Send" />)

    const icon = screen.getByRole("img", { name: "Send" })
    expect(icon).toHaveAttribute("data-v2-utility-icon", "send")
    expect(icon).toHaveAttribute("stroke-width", "1.75")
  })

  it("reuses the exact bottom-bar artwork throughout V2", () => {
    const { container } = render(() => (
      <>
        <V2Icon name="chat" />
        <V2Icon name="doc" />
        <V2Icon name="people" />
        <V2Icon name="search" />
        <V2Icon name="plus" />
        <V2Icon name="mic" />
      </>
    ))

    expect(
      Array.from(container.querySelectorAll("[data-v2-kitchen-icon]")).map(
        (icon) => icon.getAttribute("data-v2-kitchen-icon")
      )
    ).toEqual(["chats", "files", "friends", "search", "plus", "mic"])
  })

  it("keeps V2-only utility icons inside the shared icon system", () => {
    const { container } = render(() => (
      <>
        <V2Icon name="audio" />
        <V2Icon name="flask" />
        <V2Icon name="play" />
        <V2Icon name="reset" />
        <V2Icon name="stop" />
      </>
    ))

    expect(container.querySelectorAll("svg.v2-icon")).toHaveLength(5)
    expect(container.querySelectorAll("[data-v2-utility-icon]")).toHaveLength(5)
    expect(container.querySelector("svg.lucide")).toBeNull()
  })

  it("keeps compatibility imports inside the bottom-bar icon family", () => {
    const { container } = render(() => (
      <>
        <Search />
        <Plus />
        <Mic />
        <PhoneCall />
      </>
    ))

    expect(
      Array.from(container.querySelectorAll("[data-v2-kitchen-icon]")).map(
        (icon) => icon.getAttribute("data-v2-kitchen-icon")
      )
    ).toEqual(["search", "plus", "mic"])
    expect(container.querySelector('[data-v2-icon="phone"]')).not.toBeNull()
    expect(container.querySelectorAll("[data-v2-utility-icon]")).toHaveLength(1)
    expect(container.querySelector("svg.lucide")).toBeNull()
  })
})
