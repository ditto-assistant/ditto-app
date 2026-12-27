import { flush } from "solid-js"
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
    flush()
    const input = screen.getByRole("textbox") as HTMLInputElement

    fireEvent.input(input, { target: { value: "514-555-0147" } })

    flush()
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")
    expect(isLikelyE164(onChange.mock.lastCall?.[0])).toBe(true)

    fireEvent.input(input, { target: { value: "1-514-555-0147" } })

    flush()
    expect(input.value).toBe("5145550147")
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")

    fireEvent.input(input, { target: { value: "+1-514-555-0147" } })

    flush()
    expect(onChange).toHaveBeenLastCalledWith("+15145550147")
  })

  it("blocks a doubled NANP prefix and an unknown international prefix", () => {
    expect(isLikelyE164("+115145550147")).toBe(false)
    expect(isLikelyE164("+1514555014")).toBe(false)

    const onChange = vi.fn()
    render(() => <PhoneInput onChange={onChange} />)
    const input = screen.getByRole("textbox") as HTMLInputElement
    fireEvent.input(input, { target: { value: "+9995145550147" } })
    flush()
    expect(input.value).toBe("+9995145550147")
    expect(onChange).toHaveBeenLastCalledWith("")

    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "GB" },
    })
    flush()
    expect(input.value).toBe("+9995145550147")
    expect(onChange).toHaveBeenLastCalledWith("")

    fireEvent.input(input, { target: { value: "009995145550147" } })

    flush()
    expect(onChange).toHaveBeenLastCalledWith("")
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "CA" },
    })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("")
  })

  it("does not double-prefix digit-only international pastes with ten national digits", () => {
    const onChange = vi.fn()
    render(() => <PhoneInput onChange={onChange} />)
    const country = screen.getByRole("combobox", { name: "Country" })
    const input = screen.getByRole("textbox") as HTMLInputElement

    fireEvent.change(country, { target: { value: "GB" } })

    flush()
    fireEvent.input(input, { target: { value: "447911123456" } })
    flush()
    expect(input.value).toBe("7911123456")
    expect(onChange).toHaveBeenLastCalledWith("+447911123456")

    fireEvent.change(country, { target: { value: "IN" } })
    flush()
    fireEvent.input(input, { target: { value: "919876543210" } })
    flush()
    expect(input.value).toBe("9876543210")
    expect(onChange).toHaveBeenLastCalledWith("+919876543210")

    fireEvent.input(input, { target: { value: "7911123456" } })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("+917911123456")
  })

  it("uses French number rules to distinguish a pasted dial code from national digits", () => {
    const onChange = vi.fn()
    render(() => <PhoneInput onChange={onChange} />)
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), {
      target: { value: "FR" },
    })
    flush()
    const input = screen.getByRole("textbox") as HTMLInputElement

    fireEvent.input(input, { target: { value: "33612345678" } })

    flush()
    expect(input.value).toBe("612345678")
    expect(onChange).toHaveBeenLastCalledWith("+33612345678")

    fireEvent.input(input, { target: { value: "336123456" } })

    flush()
    expect(input.value).toBe("336123456")
    expect(onChange).toHaveBeenLastCalledWith("+33336123456")
  })

  it("accepts only lengths the country uses (DITTO-3977)", () => {
    for (const value of ["+4416555", "+3312345", "+447911123456789"])
      expect(isLikelyE164(value)).toBe(false)
    for (const value of ["+447911123456", "+4930123456", "+6531234567"])
      expect(isLikelyE164(value)).toBe(true)
  })

  it("explains an incomplete number after leaving the field, until it is fixed", () => {
    render(() => <PhoneInput onChange={vi.fn()} />)
    const input = screen.getByRole("textbox", { name: "Phone number" })

    fireEvent.input(input, { target: { value: "+4416555" } })
    flush()
    expect(screen.queryByRole("alert")).toBeNull()

    fireEvent.blur(input)
    flush()
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAccessibleDescription("Enter a complete phone number.")

    fireEvent.input(input, { target: { value: "+447911123456" } })
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(input).not.toHaveAttribute("aria-invalid")
  })
})
