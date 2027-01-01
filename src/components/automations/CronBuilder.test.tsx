import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { CronBuilder, missingFromSchedule, parseCron } from "./CronBuilder"
import { cronError, formatCron } from "./cronFormat"
import { isCronWithoutDay } from "./cronWithoutDay"

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  T: (props: { children: unknown }) => props.children,
  useT: () => (text: string) => text,
}))

function setup(initial: string) {
  const [cron, setCron] = createSignal(initial)
  const view = render(() => <CronBuilder value={cron()} onChange={setCron} />)
  const press = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
  }
  // What the browser does as somebody types: the field already holds the new
  // value when the event arrives.
  const type = (label: RegExp, value: string) => {
    const field = screen.getByLabelText<HTMLInputElement>(label)
    fireEvent.input(field, { target: { value } })
    flush()
    return field
  }
  return { cron, press, type, ...view }
}

describe("CronBuilder", () => {
  it("never swaps in a day nobody chose when the last one is turned off", () => {
    const { cron, press } = setup("0 10 * * 0")
    press("Sun")
    expect(isCronWithoutDay(cron())).toBe(true)
    expect(cronError(cron())).not.toBeNull()
    expect(
      screen
        .getAllByRole("button")
        .every((day) => day.getAttribute("aria-pressed") === "false")
    ).toBe(true)

    press("Wed")
    expect(cron()).toBe("0 10 * * 3")
  })

  it("keeps the time and the empty days when it mounts again", () => {
    const first = setup("30 7 * * 1")
    first.press("Mon")
    const left = first.cron()
    first.unmount()

    const second = setup(left)
    second.press("Fri")
    expect(second.cron()).toBe("30 7 * * 5")
  })

  it("says that months without the chosen day are skipped", () => {
    const first = setup("0 9 28 * *")
    expect(screen.queryByText(/are skipped/)).toBeNull()
    first.unmount()
    setup("0 9 31 * *")
    expect(screen.getByText(/are skipped/)).toBeVisible()
  })

  it("names the repeat select and the day buttons", () => {
    setup("0 10 * * 0")
    expect(screen.getByRole("combobox", { name: "Repeats" })).toBeTruthy()
    expect(screen.getByRole("group", { name: "Days" })).toBeTruthy()
  })

  it("reads a schedule with no day as weekly and never describes one", () => {
    expect(parseCron("0 10 * *")).toMatchObject({ freq: "weekly", days: [] })
    expect(formatCron("0 10 * *")).toBe("0 10 * *")
  })

  it("leaves a half-erased time blank and asks for one", () => {
    const { cron, type } = setup("45 9 * * *")
    const field = type(/^at$/, "")
    expect(field.value).toBe("")
    expect(cronError(cron())).not.toBeNull()
    expect(formatCron(cron())).toBe(cron())
    expect(field).toHaveAccessibleDescription("Pick a time.")

    type(/^at$/, "08:45")
    expect(cron()).toBe("45 8 * * *")
    expect(screen.queryByText("Pick a time.")).toBeNull()
  })

  it("never writes to a field that is being typed in", () => {
    // Writing "" to a half-erased time erases the part that is left.
    const { type } = setup("45 9 15 * *")
    const write = vi.spyOn(HTMLInputElement.prototype, "value", "set")
    type(/^at$/, "")
    type(/on day/, "")
    type(/on day/, "2")
    type(/on day/, "20")
    // One write each: the typing itself.
    expect(write).toHaveBeenCalledTimes(4)
    write.mockRestore()
  })

  it("keeps the day of the month as typed", () => {
    const { cron, type } = setup("0 9 15 * *")
    const field = type(/on day/, "")
    expect(field.value).toBe("")
    expect(missingFromSchedule(cron())).toBe("Enter a day from 1 to 31.")
    type(/on day/, "2")
    type(/on day/, "20")
    expect(field.value).toBe("20")
    expect(cron()).toBe("0 9 20 * *")

    for (const wrong of ["0", "45", "-3", "2.5"]) {
      type(/on day/, wrong)
      expect(field.value).toBe(wrong)
      expect(cronError(cron())).not.toBeNull()
      expect(field).toHaveAccessibleDescription("Enter a day from 1 to 31.")
    }
  })

  it("keeps the minute of an hourly schedule as typed", () => {
    const { cron, type } = setup("15 * * * *")
    expect(type(/at minute/, "").value).toBe("")
    expect(cronError(cron())).not.toBeNull()
    expect(screen.getByText("Enter a minute from 0 to 59.")).toBeVisible()
    type(/at minute/, "30")
    expect(cron()).toBe("30 * * * *")
  })

  it("keeps what is blank, and the rest, when it mounts again", () => {
    const first = setup("45 9 15 * *")
    first.type(/^at$/, "")
    const left = first.cron()
    first.unmount()

    const second = setup(left)
    expect(screen.getByLabelText(/^at$/)).toHaveValue("")
    expect(screen.getByLabelText(/on day/)).toHaveValue(15)
    second.type(/^at$/, "07:30")
    expect(second.cron()).toBe("30 7 15 * *")
  })

  it("never fills in a blank part when the frequency changes", () => {
    const { cron, type } = setup("45 9 * * *")
    type(/^at$/, "")
    for (const freq of ["hourly", "weekly", "monthly", "daily"]) {
      fireEvent.change(screen.getByRole("combobox", { name: "Repeats" }), {
        target: { value: freq },
      })
      flush()
      expect(cronError(cron())).not.toBeNull()
      expect(missingFromSchedule(cron())).not.toBeNull()
    }
  })
})
