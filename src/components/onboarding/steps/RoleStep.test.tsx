/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import RoleStep from "./RoleStep"

const renderStep = (
  overrides: Partial<Parameters<typeof RoleStep>[0]> = {}
) => {
  const props = {
    eyebrow: "Step 2 of 4",
    role: "",
    roleDetail: "",
    saving: false,
    onChange: vi.fn(),
    onSubmit: vi.fn(),
    onSkip: vi.fn(),
    ...overrides,
  }
  render(() => <RoleStep {...props} />)
  flush()
  return props
}

const pick = (label: string) => {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(label) }))
  flush()
}

describe("RoleStep", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("starts from the answer it is given, including the detail", () => {
    renderStep({ role: "other", roleDetail: "Real estate agent" })
    expect(
      screen.getByRole("radio", { name: /Something else/ })
    ).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("textbox")).toHaveValue("Real estate agent")
  })

  it("reports every change so the parent can keep it across Back", () => {
    const props = renderStep()
    pick("Developer")
    expect(props.onChange).toHaveBeenLastCalledWith("developer", "")
    pick("Something else")
    fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Chef" },
    })
    expect(props.onChange).toHaveBeenLastCalledWith("other", "Chef")
  })

  // DITTO-1769: the 80-character limit was enforced with no counter.
  it("counts the detail against its 80-character limit", () => {
    renderStep({ role: "other", roleDetail: "" })
    const input = screen.getByRole("textbox")
    expect(input).toHaveAttribute("maxlength", "80")
    const counter = screen.getByTestId("onboarding-role-detail-count")
    expect(counter).toHaveTextContent("0/80")
    expect(input.getAttribute("aria-describedby")).toBe(counter.id)
    fireEvent.input(input, { target: { value: "x".repeat(80) } })
    flush()
    expect(counter).toHaveTextContent("80/80")
  })

  // DITTO-1769: the field appeared under the sticky action row.
  it("brings the detail field into view above the action row and focuses it", () => {
    const scrollIntoView = vi.fn()
    const proto = HTMLElement.prototype
    const saved = {
      scrollIntoView: Object.getOwnPropertyDescriptor(proto, "scrollIntoView"),
      offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
    }
    Object.defineProperty(proto, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    })
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("onboarding-actions") ? 120 : 0
      },
    })
    onTestFinished(() => {
      for (const [name, descriptor] of Object.entries(saved)) {
        if (descriptor) Object.defineProperty(proto, name, descriptor)
        else delete (proto as unknown as Record<string, unknown>)[name]
      }
    })
    renderStep()
    pick("Something else")
    const input = screen.getByRole("textbox")
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
    expect(input.closest("label")?.style.scrollMarginBottom).toBe("136px")
    expect(document.activeElement).toBe(input)
  })

  it("submits a trimmed detail only for Something else", () => {
    const props = renderStep({ role: "other", roleDetail: "  Chef  " })
    fireEvent.click(screen.getByTestId("onboarding-role-continue"))
    expect(props.onSubmit).toHaveBeenCalledWith("other", "Chef")
  })
})
