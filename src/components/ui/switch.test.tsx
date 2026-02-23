/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { Switch } from "./switch"

// ============================================================================
// Helpers
// ============================================================================

/** Find the Kobalte control element (the visible track) */
function getControl(container: HTMLElement): HTMLElement | null {
  return container.querySelector("[id$='-control']")
}

/** Find the Kobalte thumb element */
function getThumb(container: HTMLElement): HTMLElement | null {
  return container.querySelector("[id$='-thumb']")
}

/** Find the root group element */
function getRoot(container: HTMLElement): HTMLElement | null {
  return container.querySelector("[role='group']")
}

// ============================================================================
// Tests: Switch Component
// ============================================================================

describe("Switch", () => {
  // --------------------------------------------------------------------------
  // Rendering
  // --------------------------------------------------------------------------

  describe("rendering", () => {
    it("should render without crashing", () => {
      const { container } = render(() => <Switch />)
      expect(container.querySelector("[role='switch']")).toBeInTheDocument()
    })

    it("should render with an aria-label on the root group", () => {
      const { container } = render(() => <Switch aria-label="Toggle feature" />)
      const root = getRoot(container)
      expect(root).toHaveAttribute("aria-label", "Toggle feature")
    })

    it("should render as unchecked by default", () => {
      render(() => <Switch />)
      expect(screen.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false"
      )
    })

    it("should render as checked when checked prop is true", () => {
      render(() => <Switch checked={true} />)
      expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true")
    })

    it("should render as unchecked when checked prop is false", () => {
      render(() => <Switch checked={false} />)
      expect(screen.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false"
      )
    })

    it("should render a hidden checkbox input", () => {
      render(() => <Switch />)
      const input = screen.getByRole("switch")
      expect(input.tagName).toBe("INPUT")
      expect(input).toHaveAttribute("type", "checkbox")
    })
  })

  // --------------------------------------------------------------------------
  // Interaction
  // --------------------------------------------------------------------------

  describe("interaction", () => {
    it("should call onChange when clicked", () => {
      const onChange = vi.fn()
      render(() => <Switch checked={false} onChange={onChange} />)

      screen.getByRole("switch").click()

      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith(true)
    })

    it("should call onChange with false when toggling off", () => {
      const onChange = vi.fn()
      render(() => <Switch checked={true} onChange={onChange} />)

      screen.getByRole("switch").click()

      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith(false)
    })

    it("should not call onChange when disabled", () => {
      const onChange = vi.fn()
      render(() => <Switch disabled={true} onChange={onChange} />)

      screen.getByRole("switch").click()

      expect(onChange).not.toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // Disabled state
  // --------------------------------------------------------------------------

  describe("disabled state", () => {
    it("should have disabled attribute when disabled prop is true", () => {
      render(() => <Switch disabled={true} />)
      expect(screen.getByRole("switch")).toBeDisabled()
    })

    it("should not have disabled attribute by default", () => {
      render(() => <Switch />)
      expect(screen.getByRole("switch")).not.toBeDisabled()
    })
  })

  // --------------------------------------------------------------------------
  // Size variants
  // --------------------------------------------------------------------------

  describe("size variants", () => {
    it("should render default size when size prop is not provided", () => {
      const { container } = render(() => <Switch />)
      const control = getControl(container)
      expect(control).toBeInTheDocument()
      expect(control!.className).toContain("h-[1.15rem]")
      expect(control!.className).toContain("w-8")
    })

    it("should render small size when size is 'sm'", () => {
      const { container } = render(() => <Switch size="sm" />)
      const control = getControl(container)
      expect(control).toBeInTheDocument()
      expect(control!.className).toContain("h-3.5")
      expect(control!.className).toContain("w-6")
    })

    it("should render default thumb size", () => {
      const { container } = render(() => <Switch />)
      const thumb = getThumb(container)
      expect(thumb).toBeInTheDocument()
      expect(thumb!.className).toContain("size-4")
    })

    it("should render small thumb size when size is 'sm'", () => {
      const { container } = render(() => <Switch size="sm" />)
      const thumb = getThumb(container)
      expect(thumb).toBeInTheDocument()
      expect(thumb!.className).toContain("size-3")
    })
  })

  // --------------------------------------------------------------------------
  // Custom class
  // --------------------------------------------------------------------------

  describe("custom class", () => {
    it("should apply custom class to the root element", () => {
      const { container } = render(() => <Switch class="my-custom-class" />)
      const root = getRoot(container)
      expect(root).toBeInTheDocument()
      expect(root!.className).toContain("my-custom-class")
    })

    it("should preserve default classes when custom class is added", () => {
      const { container } = render(() => <Switch class="extra" />)
      const root = getRoot(container)
      expect(root!.className).toContain("inline-flex")
      expect(root!.className).toContain("extra")
    })
  })
})
