import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { CronBuilder, parseCron } from "./CronBuilder"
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
  return { cron, press, ...view }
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
})
