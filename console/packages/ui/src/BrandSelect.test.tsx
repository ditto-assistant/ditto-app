import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, it } from "vitest";
import { BrandSelect } from "./BrandSelect";
afterEach(cleanup);
const options = [
  { value: "all", label: "All routers" },
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];
it("supports keyboard selection, typeahead, Escape and outside dismissal", () => {
  render(() => {
    const [value, setValue] = createSignal("all");
    return <BrandSelect label="Router" value={value()} options={options} onChange={setValue} />;
  });
  const trigger = screen.getByRole("combobox");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.keyDown(trigger, { key: "End" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(trigger.textContent).toContain("Beta");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "a" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(trigger.textContent).toContain("All routers");
  fireEvent.click(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: "Alpha" }));
  expect(trigger.textContent).toContain("Alpha");
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("listbox")).toBeNull();
});
it("disables empty selections", () => {
  render(() => <BrandSelect label="Router" value="" options={[]} onChange={() => {}} />);
  expect(screen.getByRole("combobox").hasAttribute("disabled")).toBe(true);
});
