import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@unovis/solid", () => ({
  VisHeatmap: () => null,
  VisSingleContainer: (props: { children?: unknown }) => props.children,
  VisTooltip: () => null,
}));
vi.mock("@unovis/ts", () => ({ Sizing: { Extend: "extend" } }));
import {
  activityWindowDays,
  createYearActivityDays,
  createThresholds,
  createActivityLegendBins,
  intensityFor,
  YearActivityCalendar,
} from "./YearActivityCalendar";
afterEach(cleanup);
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
const now = "2026-09-13T12:00:00Z";
describe("compact activity", () => {
  it("uses authoritative account age at the 30-day boundary", () => {
    expect(activityWindowDays("2026-08-14T12:00:00Z", now)).toBe(30);
    expect(activityWindowDays("2026-08-14T12:00:01Z", now)).toBe(7);
    for (const age of [null, undefined, "bad", "2027-01-01"])
      expect(activityWindowDays(age, now)).toBe(7);
  });
  it.each([7, 30] as const)("renders only %i UTC days with explicit zeros", (count) => {
    const days = createYearActivityDays(
      [
        { date: "2026-09-12", requests: 12 },
        { date: "2026-09-14", requests: 999 },
      ],
      now,
      count,
    );
    expect(days).toHaveLength(count);
    expect(days.at(-1)).toMatchObject({ date: "2026-09-13", requests: 0 });
    expect(days.at(-2)?.requests).toBe(12);
    render(() => <YearActivityCalendar activity={days} generatedAt={now} windowDays={count} />);
    expect(screen.getAllByRole("button")).toHaveLength(count);
    expect(screen.getByText("Last " + count + " days")).toBeTruthy();
    const today = screen.getByRole("button", { name: /Sunday, September 13, 2026/ });
    today.focus();
    expect(screen.getByRole("dialog").textContent).toContain("No recorded requests");
    fireEvent.keyDown(today, { key: "ArrowUp" });
    expect(screen.getByRole("dialog").textContent).toContain("12");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.pointerEnter(today);
    fireEvent.click(today);
    expect(today.getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("keeps sparse-data legend bins honest", () => {
    const days = createYearActivityDays([{ date: "2026-09-12", requests: 5 }], now, 7);
    const thresholds = createThresholds(days);
    expect(thresholds).toEqual([5]);
    expect(createActivityLegendBins(thresholds)).toEqual([
      { level: 0, label: "0" },
      { level: 1, label: "5+", threshold: 5 },
    ]);
    expect(intensityFor(days.at(-2)!, thresholds)).toBe(1);
    expect(intensityFor(days.at(-1)!, thresholds)).toBe(0);
  });
});
