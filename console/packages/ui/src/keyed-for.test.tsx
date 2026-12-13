import { render, screen } from "@solidjs/testing-library";
import { createSignal, onMount } from "solid-js";
import { describe, expect, it } from "vitest";
import { KeyedFor } from "./keyed-for";
import { Tabs } from "./tabs";

describe("KeyedFor", () => {
  it("keeps rows alive when the list is rebuilt from new objects", () => {
    const [items, setItems] = createSignal([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    let mounts = 0;
    render(() => (
      <KeyedFor each={items()} by={(item) => item.id}>
        {(item) => {
          onMount(() => (mounts += 1));
          return <span data-testid={`row-${item().id}`}>{item().label}</span>;
        }}
      </KeyedFor>
    ));
    const alpha = screen.getByTestId("row-a");
    setItems([
      { id: "a", label: "Alpha 2" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ]);
    expect(mounts).toBe(3);
    expect(screen.getByTestId("row-a")).toBe(alpha);
    expect(alpha.textContent).toBe("Alpha 2");
    setItems([{ id: "c", label: "Gamma" }]);
    expect(screen.queryByTestId("row-a")).toBeNull();
    expect(screen.getByTestId("row-c").textContent).toBe("Gamma");
  });
});

describe("Tabs", () => {
  it("keeps its buttons (and a keyboard user's focus) when options are rebuilt", () => {
    const [count, setCount] = createSignal<number | undefined>(undefined);
    render(() => (
      <Tabs
        label="View"
        value="edit"
        onChange={() => undefined}
        options={[
          { value: "edit", label: "Rewrite" },
          { value: "history", label: "History", count: count() },
        ]}
      />
    ));
    const history = screen.getByRole("tab", { name: /History/ });
    history.focus();
    setCount(4);
    expect(screen.getByRole("tab", { name: /History/ })).toBe(history);
    expect(document.activeElement).toBe(history);
    expect(history.textContent).toContain("4");
  });
});
