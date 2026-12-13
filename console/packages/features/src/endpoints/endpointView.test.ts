import { afterEach, describe, expect, it, vi } from "vitest";
import { readEndpointView, writeEndpointView } from "./endpointView";

describe("endpoint inspection state", () => {
  afterEach(() => vi.unstubAllGlobals());
  function storage() {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    return values;
  }
  it("retains inspection across remounts while separating accounts and endpoints", () => {
    storage();
    writeEndpointView("alice", "one", {
      place: { tab: "behavior", section: "tools" },
      filter: "comments",
      enabledOnly: true,
      expanded: { Jira: true },
    });
    writeEndpointView("alice", "one", { showDescriptions: true });
    expect(readEndpointView("alice", "one")).toMatchObject({
      place: { tab: "behavior", section: "tools" },
      filter: "comments",
      enabledOnly: true,
      showDescriptions: true,
      expanded: { Jira: true },
    });
    expect(readEndpointView("alice", "two").filter).toBe("");
    expect(readEndpointView("bob", "one").filter).toBe("");
    expect(readEndpointView(undefined, "one").filter).toBe("");
  });
  it("rejects corrupt state and sanitizes invalid fields", () => {
    const values = storage();
    writeEndpointView("alice", "one", { filter: "x" });
    const key = [...values.keys()][0]!;
    values.set(key, "{broken");
    expect(readEndpointView("alice", "one").filter).toBe("");
    values.set(
      key,
      JSON.stringify({
        tab: "unknown",
        filter: 2,
        enabledOnly: "yes",
        expanded: { Jira: true, GitHub: "bad" },
      }),
    );
    expect(readEndpointView("alice", "one")).toMatchObject({
      place: undefined,
      filter: "",
      enabledOnly: false,
      expanded: { Jira: true },
    });
  });
  it("reads a place stored by the eight-tab page through the retired-tab aliases", () => {
    const values = storage();
    writeEndpointView("alice", "one", { filter: "x" });
    const key = [...values.keys()][0]!;
    values.set(key, JSON.stringify({ tab: "dittos" }));
    expect(readEndpointView("alice", "one").place).toEqual({ tab: "behavior", section: "memory" });
  });
  it("keeps the UI usable without browser storage", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("unavailable");
      },
      setItem: () => {
        throw new Error("unavailable");
      },
    });
    expect(() => writeEndpointView("alice", "one", { place: { tab: "behavior" } })).not.toThrow();
    expect(readEndpointView("alice", "one").filter).toBe("");
  });
});
