import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import {
  V2SettingsActionRow,
  V2SettingsDisclosure,
  V2SettingsGroup,
  V2SettingsRow,
} from "./V2SettingsPrimitives"

afterEach(cleanup)

describe("V2 Settings primitives", () => {
  it("labels a settings group from its heading by default", () => {
    render(() => (
      <V2SettingsGroup title="Privacy">
        <V2SettingsRow title="History" />
      </V2SettingsGroup>
    ))

    const group = screen.getByRole("region", { name: "Privacy" })
    const heading = within(group).getByRole("heading", { name: "Privacy" })

    expect(group.getAttribute("aria-labelledby")).toBe(heading.id)
  })

  it("keeps the primary row action separate from trailing controls", () => {
    const onActivate = vi.fn()
    const onRemove = vi.fn()

    render(() => (
      <V2SettingsActionRow
        title="Work account"
        description="Connected"
        ariaLabel="Open Work account"
        action={<button onClick={onRemove}>Remove</button>}
        trailing={<span>Current</span>}
        onActivate={onActivate}
      />
    ))

    const open = screen.getByRole("button", { name: "Open Work account" })
    const remove = screen.getByRole("button", { name: "Remove" })
    const row = open.closest(".v2-settings-action-row")
    const controls = Array.from(
      row?.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>(
        "button, a"
      ) ?? []
    )

    expect(open.contains(remove)).toBe(false)
    expect(row).toHaveAttribute("data-has-icon", "false")
    expect(controls).toEqual([open, remove])
    fireEvent.click(remove)
    flush()
    expect(onRemove).toHaveBeenCalledOnce()
    expect(onActivate).not.toHaveBeenCalled()

    fireEvent.click(open)
    flush()
    expect(onActivate).toHaveBeenCalledOnce()
  })

  it("uses native disabled button and link semantics", () => {
    const onActivate = vi.fn()
    const { unmount } = render(() => (
      <V2SettingsActionRow
        title="Unavailable"
        ariaLabel="Open unavailable setting"
        disabled
        onActivate={onActivate}
      />
    ))

    const disabled = screen.getByRole("button", {
      name: "Open unavailable setting",
    })
    expect(disabled).toBeDisabled()
    fireEvent.click(disabled)
    flush()
    expect(onActivate).not.toHaveBeenCalled()

    unmount()
    render(() => (
      <V2SettingsActionRow
        title="Documentation"
        ariaLabel="Open documentation"
        href="/docs"
      />
    ))

    expect(
      screen.getByRole("link", { name: "Open documentation" })
    ).toHaveAttribute("href", "/docs")
  })

  it("exposes row tones and list semantics without changing content", () => {
    render(() => (
      <ul>
        <V2SettingsRow
          as="li"
          title="Storage almost full"
          tone="warning"
          role="status"
          ariaLive="polite"
        />
      </ul>
    ))

    const row = screen.getByRole("status")
    expect(row.tagName).toBe("LI")
    expect(row).toHaveAttribute("data-tone", "warning")
    expect(row).toHaveAttribute("aria-live", "polite")
  })

  it("keeps disclosure state controlled and isolates its header action", () => {
    const onRefresh = vi.fn()

    const Harness = () => {
      const [open, setOpen] = createSignal(false)
      return (
        <V2SettingsDisclosure
          open={open()}
          onOpenChange={setOpen}
          label="Toggle API keys"
          title="API keys"
          action={<button onClick={onRefresh}>Refresh</button>}
        >
          <p>Key list</p>
        </V2SettingsDisclosure>
      )
    }

    render(() => <Harness />)

    const trigger = screen.getByRole("button", { name: "Toggle API keys" })
    const refresh = screen.getByRole("button", { name: "Refresh" })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Key list")).not.toBeInTheDocument()

    fireEvent.click(refresh)
    flush()
    expect(onRefresh).toHaveBeenCalledOnce()
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Key list")).toBeInTheDocument()
    expect(trigger).toHaveAttribute(
      "aria-controls",
      screen.getByText("Key list").parentElement?.id
    )
  })
})
