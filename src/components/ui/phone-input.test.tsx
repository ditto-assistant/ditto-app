import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

import { isLikelyE164, PhoneInput } from "./phone-input"

afterEach(cleanup)

describe("PhoneInput", () => {
  it("sends a Canadian national number with exactly one +1", () => {
    const onChange = vi.fn()
    render(() => <PhoneInput onChange={onChange} />)
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "CA" },
    })
    const input = screen.getByRole("textbox") as HTMLInputElement

    fireEvent.input(input, { target: { value: "514-555-0147" } })
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")
    expect(isLikelyE164(onChange.mock.lastCall?.[0])).toBe(true)

    fireEvent.input(input, { target: { value: "1-514-555-0147" } })
    expect(input.value).toBe("5145550147")
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")

    fireEvent.input(input, { target: { value: "+1-514-555-0147" } })
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")
  })

  it("blocks a doubled NANP prefix and an unknown international prefix", () => {
    expect(isLikelyE164("+115145550147")).toBe(false)
    expect(isLikelyE164("+1514555014")).toBe(false)

    const onChange = vi.fn()
    render(() => <PhoneInput onChange={onChange} />)
    const input = screen.getByRole("textbox") as HTMLInputElement
    fireEvent.input(input, { target: { value: "+9995145550147" } })
    expect(input.value).toBe("+9995145550147")
    expect(onChange).toHaveBeenLastCalledWith("")

    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "GB" },
    })
    expect(input.value).toBe("+9995145550147")
    expect(onChange).toHaveBeenLastCalledWith("")

    fireEvent.input(input, { target: { value: "009995145550147" } })
    expect(onChange).toHaveBeenLastCalledWith("")
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "CA" },
    })
    expect(onChange).toHaveBeenLastCalledWith("")
  })
})
