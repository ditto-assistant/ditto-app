/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { TabPanel, Tabs } from "./tabs";

/**
 * jsdom computes no layout and ships no matchMedia, so the viewport is
 * whatever the setup file's stub says. Read back rather than imported —
 * vitest.setup.ts is in no package tsconfig — and asserted, so a stub that
 * failed to install fails the test instead of making every width assertion a
 * no-op.
 */
const setViewportWidth = (globalThis as { __setViewportWidth?: (width: number) => void })
  .__setViewportWidth;
if (!setViewportWidth) throw new Error("vitest.setup.ts did not install the viewport stub");

afterEach(() => {
  cleanup();
  setViewportWidth(1440);
});

const SECTIONS = ["Connect", "Keys", "Settings", "Prompt", "Tools", "Access", "Activity"];

function renderTabs(labels: string[] = SECTIONS, panelId = "sections") {
  const [value, setValue] = createSignal(labels[0]!);
  render(() => (
    <>
      <Tabs
        label="Endpoint sections"
        panelId={panelId}
        value={value()}
        onChange={setValue}
        options={labels.map((label) => ({ value: label, label }))}
      />
      <TabPanel panelId={panelId} activeTab={value()}>
        <p>{value()} content</p>
      </TabPanel>
    </>
  ));
  return value;
}

describe("Tabs on a pointer viewport", () => {
  it("is one tab stop, with the arrows moving inside it", () => {
    const value = renderTabs();
    const connect = screen.getByRole("tab", { name: "Connect" });
    expect(connect.getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("tab", { name: "Keys" }).getAttribute("tabindex")).toBe("-1");

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(value()).toBe("Keys");
    expect(screen.getByRole("tab", { name: "Keys" }).getAttribute("tabindex")).toBe("0");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Keys" }));
  });

  it("wraps at both ends and jumps with Home and End", () => {
    const value = renderTabs();
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
    expect(value()).toBe("Activity");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(value()).toBe("Connect");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(value()).toBe("Activity");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(value()).toBe("Connect");
  });

  /** The buttons claimed role="tab" while controlling nothing before this. */
  it("points every tab at the region it controls, which names the active tab", () => {
    renderTabs();
    for (const label of SECTIONS) {
      expect(screen.getByRole("tab", { name: label }).getAttribute("aria-controls")).toBe(
        "sections",
      );
    }
    const panel = screen.getByRole("tabpanel");
    expect(panel.id).toBe("sections");
    expect(panel.getAttribute("aria-labelledby")).toBe("sections-tab-Connect");
    expect(document.getElementById("sections-tab-Connect")).toBeTruthy();
  });

  it("keeps the strip on a wide screen however many sections there are", () => {
    renderTabs([...SECTIONS, "Extra", "More"]);
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.queryByTestId("tabs-sheet-trigger")).toBeNull();
  });
});

/**
 * A strip that scrolls with its scrollbar hidden gives no sign the later
 * sections exist, and seven of them do not fit a phone. Above the threshold a
 * phone gets the same sheet the shell's primary nav uses.
 */
describe("Tabs on a phone", () => {
  it("collapses to a sheet that names the current section", () => {
    setViewportWidth(390);
    renderTabs();
    const trigger = screen.getByTestId("tabs-sheet-trigger");
    expect(trigger.textContent).toContain("Connect");
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("selects from the sheet and closes it", () => {
    setViewportWidth(390);
    const value = renderTabs();
    fireEvent.click(screen.getByTestId("tabs-sheet-trigger"));
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(value()).toBe("Activity");
    expect(screen.getByTestId("tabs-sheet-trigger").textContent).toContain("Activity");
  });

  it("keeps the strip when there are few enough sections to fit", () => {
    setViewportWidth(390);
    renderTabs(["Connect", "Keys", "Settings"]);
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.queryByTestId("tabs-sheet-trigger")).toBeNull();
  });

  it("returns to the strip when the window grows", () => {
    setViewportWidth(390);
    renderTabs();
    expect(screen.getByTestId("tabs-sheet-trigger")).toBeTruthy();
    setViewportWidth(1440);
    expect(screen.queryByTestId("tabs-sheet-trigger")).toBeNull();
    expect(screen.getByRole("tablist")).toBeTruthy();
  });
});

/**
 * The options list is not fixed: Access exists only on an organization
 * endpoint, so switching workspace adds and removes a section under a live
 * strip.
 */
describe("Tabs when the section list changes", () => {
  it("does not keep focusing a section that has gone away", () => {
    const [labels, setLabels] = createSignal(SECTIONS);
    const [value, setValue] = createSignal("Connect");
    render(() => (
      <Tabs
        label="Endpoint sections"
        panelId="sections"
        value={value()}
        onChange={setValue}
        options={labels().map((label) => ({ value: label, label }))}
      />
    ));
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(value()).toBe("Activity");

    setLabels(SECTIONS.filter((label) => label !== "Access"));
    expect(screen.queryByRole("tab", { name: "Access" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(value()).toBe("Connect");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Connect" }));
    expect(document.activeElement?.isConnected).toBe(true);
  });
});
