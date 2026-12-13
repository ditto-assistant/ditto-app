import { beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  // jsdom exposes localStorage only for http origins; use an in-memory stand-in.
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  });
});
import {
  isManagerRole,
  readStoredSelection,
  selectionFromSearch,
  workspaceStorageKey,
} from "./workspace";

describe("workspace selection", () => {
  it("reads a company selection from the URL and treats blanks as personal", () => {
    expect(selectionFromSearch("?company=abc")).toEqual({ kind: "company", companyId: "abc" });
    expect(selectionFromSearch("?company=")).toEqual({ kind: "personal" });
    expect(selectionFromSearch("?company=personal")).toEqual({ kind: "personal" });
    expect(selectionFromSearch("?other=1")).toBeNull();
  });

  it("falls back to personal on missing or corrupt storage", () => {
    const key = workspaceStorageKey("admin");
    localStorage.removeItem(key);
    expect(readStoredSelection(key)).toEqual({ kind: "personal" });
    localStorage.setItem(key, "{not json");
    expect(readStoredSelection(key)).toEqual({ kind: "personal" });
    localStorage.setItem(key, JSON.stringify({ kind: "company", companyId: "c1" }));
    expect(readStoredSelection(key)).toEqual({ kind: "company", companyId: "c1" });
  });

  it("keeps the storage key per console so admin and developer do not collide", () => {
    expect(workspaceStorageKey("admin")).not.toBe(workspaceStorageKey("developer"));
  });

  it("recognizes managers", () => {
    expect(isManagerRole("owner")).toBe(true);
    expect(isManagerRole("admin")).toBe(true);
    expect(isManagerRole("member")).toBe(false);
    expect(isManagerRole(undefined)).toBe(false);
  });
});
