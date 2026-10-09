import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { FusionModeControl } from "./FusionModeControl"

describe("Fusion access feedback", () => {
  it.each(["Checking model access…", "Fusion requires Pro"])(
    "disables rejected toggles and explains %s",
    async (reason) => {
      const toggle = vi.fn()
      const [disabled, setDisabled] = createSignal(true)
      render(() => (
        <FusionModeControl
          enabled={false}
          count={0}
          disabled={disabled()}
          disabledReason={disabled() ? reason : undefined}
          onToggle={toggle}
        />
      ))
      const button = screen.getByRole("switch", { name: "Toggle Fusion mode" })
      expect(button).toBeDisabled()
      expect(screen.getByRole("status")).toHaveTextContent(reason)
      await fireEvent.click(button)
      expect(toggle).not.toHaveBeenCalled()
      setDisabled(false)
      expect(screen.queryByRole("status")).toBeNull()
      await fireEvent.click(button)
      expect(toggle).toHaveBeenCalledOnce()
    }
  )
})
