import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import DittoGestureCoach from "@/components/brand/DittoGestureCoach"
import DittoSwipeStamp from "@/components/brand/DittoSwipeStamp"
import DittoSwitch from "@/components/brand/DittoSwitch"
import DittoWorkspacePill from "@/components/brand/DittoWorkspacePill"

afterEach(() => cleanup())

describe("DittoSwitch", () => {
  it("announces role=switch and toggles on click", () => {
    const Harness = () => {
      const [on, setOn] = createSignal(false)
      return <DittoSwitch checked={on()} onChange={setOn} label="Enabled" />
    }
    render(() => <Harness />)
    const el = screen.getByRole("switch", { name: "Enabled" })
    expect(el.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(el)
    flush()
    expect(el.getAttribute("aria-checked")).toBe("true")
  })

  it("marks the danger tone on the track", () => {
    const { container } = render(() => (
      <DittoSwitch checked danger onChange={() => {}} label="Contacts" />
    ))
    expect(
      container
        .querySelector(".ditto-switch-track")
        ?.getAttribute("data-danger")
    ).toBe("true")
  })
})

describe("DittoWorkspacePill", () => {
  it("renders a radiogroup and marks the selected option", () => {
    render(() => (
      <DittoWorkspacePill
        options={[
          { value: "life", label: "Life" },
          { value: "work", label: "Work" },
        ]}
        value="work"
        onChange={() => {}}
      />
    ))
    expect(screen.getByRole("radiogroup")).toBeTruthy()
    const work = screen.getByRole("radio", { name: "Work" })
    const life = screen.getByRole("radio", { name: "Life" })
    expect(work.getAttribute("aria-checked")).toBe("true")
    expect(life.getAttribute("aria-checked")).toBe("false")
  })

  it("calls onChange with the clicked option's value", () => {
    let picked = ""
    render(() => (
      <DittoWorkspacePill
        options={[
          { value: "life", label: "Life" },
          { value: "work", label: "Work" },
        ]}
        value="life"
        onChange={(v) => (picked = v)}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "Work" }))
    flush()
    expect(picked).toBe("work")
  })
})

describe("DittoSwipeStamp", () => {
  it("is decorative and carries side + coach classes", () => {
    const { container } = render(() => (
      <DittoSwipeStamp side="left" label="Later" coach />
    ))
    const el = container.querySelector(".ditto-swipe-stamp")
    expect(el?.getAttribute("aria-hidden")).toBe("true")
    expect(el?.classList.contains("ditto-stamp-left")).toBe(true)
    expect(el?.classList.contains("ditto-stamp-coach-left")).toBe(true)
    expect(el?.textContent).toBe("Later")
  })
})

describe("DittoGestureCoach", () => {
  it("renders a trail and a touch dot, decoratively", () => {
    const { container } = render(() => <DittoGestureCoach />)
    expect(container.querySelector(".ditto-gesture-trail")).toBeTruthy()
    expect(container.querySelector(".ditto-gesture-touch")).toBeTruthy()
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe(
      "true"
    )
  })

  it("applies the dismissed class when told to stop", () => {
    const { container } = render(() => <DittoGestureCoach dismissed />)
    expect(
      container.firstElementChild?.classList.contains("ditto-gesture-dismissed")
    ).toBe(true)
  })
})
