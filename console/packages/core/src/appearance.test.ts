import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAppearance,
  appearanceStorageKey,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  readStoredAppearance,
  resolveMode,
  THEME_INFO,
  writeStoredAppearance,
} from "./appearance";

describe("appearance", () => {
  // jsdom exposes localStorage only for http origins; use an in-memory stand-in.
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  });
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-ditto-theme");
    document.documentElement.removeAttribute("data-ditto-mode");
    document.documentElement.removeAttribute("data-ditto-mode-preference");
  });

  it("falls back per field when storage is partial or invalid", () => {
    const fallback = DEFAULT_APPEARANCE.admin;
    expect(normalizeAppearance(undefined, fallback)).toEqual(fallback);
    expect(normalizeAppearance({ theme: "tide" }, fallback)).toEqual({
      theme: "tide",
      mode: fallback.mode,
    });
    expect(normalizeAppearance({ theme: "neon", mode: "dark" }, fallback)).toEqual({
      theme: fallback.theme,
      mode: "dark",
    });
  });

  it("round-trips through localStorage per console", () => {
    writeStoredAppearance("developer", { theme: "signal", mode: "light" });
    expect(readStoredAppearance("developer")).toEqual({ theme: "signal", mode: "light" });
    expect(readStoredAppearance("admin")).toEqual(DEFAULT_APPEARANCE.admin);
    localStorage.setItem(appearanceStorageKey("admin"), "{not json");
    expect(readStoredAppearance("admin")).toEqual(DEFAULT_APPEARANCE.admin);
  });

  it("resolves the system preference against the OS", () => {
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
  });

  it("writes both kit attributes, the preference and the theme colour", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
    const root = document.documentElement;
    expect(applyAppearance(root, { theme: "tide", mode: "system" }, true)).toBe("dark");
    expect(root.getAttribute("data-ditto-theme")).toBe("tide");
    expect(root.getAttribute("data-ditto-mode")).toBe("dark");
    expect(root.getAttribute("data-ditto-mode-preference")).toBe("system");
    expect(root.style.colorScheme).toBe("dark");
    expect(meta.getAttribute("content")).toBe(THEME_INFO.tide.canvas.dark);
    meta.remove();
  });
});
