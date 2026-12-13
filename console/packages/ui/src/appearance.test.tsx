/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider, DEFAULT_APPEARANCE } from "@heyditto/console-core";
import { AppearanceMenu } from "./appearance";

// jsdom exposes localStorage only for http origins; use an in-memory stand-in.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
});

afterEach(() => {
  cleanup();
  store.clear();
});

describe("AppearanceMenu", () => {
  it("applies the chosen theme and mode to <html> and remembers them per console", () => {
    render(() => (
      <AppearanceProvider console="developer">
        <AppearanceMenu />
      </AppearanceProvider>
    ));
    const root = document.documentElement;
    const defaults = DEFAULT_APPEARANCE.developer;
    fireEvent.click(screen.getByTestId("appearance-trigger"));
    expect(screen.getByTestId(`theme-${defaults.theme}`).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByTestId("theme-signal"));
    expect(root.getAttribute("data-ditto-theme")).toBe("signal");
    expect(screen.getByTestId("theme-signal").getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByTestId("mode-dark"));
    expect(root.getAttribute("data-ditto-mode")).toBe("dark");
    expect(root.getAttribute("data-ditto-mode-preference")).toBe("dark");
    expect(JSON.parse(store.get("ditto:console:developer:appearance") ?? "{}")).toEqual({
      theme: "signal",
      mode: "dark",
    });

    // Off the default now, so the reset appears and restores the console default.
    fireEvent.click(screen.getByTestId("appearance-reset"));
    expect(root.getAttribute("data-ditto-theme")).toBe(defaults.theme);
    expect(root.getAttribute("data-ditto-mode-preference")).toBe(defaults.mode);
    expect(screen.queryByTestId("appearance-reset")).toBeNull();
  });
});
