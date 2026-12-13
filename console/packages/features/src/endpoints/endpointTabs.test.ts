import { describe, expect, it } from "vitest";
import { endpointPlaceSearch, resolveEndpointPlace, resolveEndpointTab } from "./endpointTabs";

describe("resolveEndpointPlace", () => {
  it("reads the four tabs with their sections and views", () => {
    expect(resolveEndpointPlace({ tab: "behavior", section: "prompt" })).toEqual({
      tab: "behavior",
      section: "prompt",
    });
    expect(resolveEndpointPlace({ tab: "access", section: "budget" })).toEqual({
      tab: "access",
      section: "budget",
    });
    expect(resolveEndpointPlace({ tab: "activity", view: "providers" })).toEqual({
      tab: "activity",
      view: "providers",
    });
  });

  it("drops a section or view the tab cannot show", () => {
    expect(resolveEndpointPlace({ tab: "behavior", section: "budget" })).toEqual({
      tab: "behavior",
    });
    expect(resolveEndpointPlace({ tab: "connect", section: "model", view: "traffic" })).toEqual({
      tab: "connect",
    });
    expect(resolveEndpointPlace({ tab: "nope" })).toBeUndefined();
  });

  /** People bookmark these, and other pages link to them. */
  it("sends every retired tab to the section that absorbed it", () => {
    const cases: Array<[string, ReturnType<typeof resolveEndpointPlace>]> = [
      ["overview", { tab: "connect" }],
      ["keys", { tab: "connect" }],
      ["settings", { tab: "behavior", section: "model" }],
      ["config", { tab: "behavior", section: "model" }],
      ["dittos", { tab: "behavior", section: "memory" }],
      ["prompt", { tab: "behavior", section: "prompt" }],
      ["tools", { tab: "behavior", section: "tools" }],
      ["access", { tab: "access" }],
      ["sessions", { tab: "activity", view: "sessions" }],
      ["providers", { tab: "activity", view: "providers" }],
      ["traffic", { tab: "activity", view: "traffic" }],
      ["subagents", { tab: "activity", view: "subagents" }],
      ["models", { tab: "activity", view: "models" }],
    ];
    for (const [tab, place] of cases)
      expect([tab, resolveEndpointPlace({ tab })]).toEqual([tab, place]);
    expect(resolveEndpointTab("dittos")).toBe("behavior");
  });

  /** Ditto Review links `?tab=settings#endpoint-settings-budget`. */
  it("follows a retired Settings anchor to the section that holds its panel", () => {
    expect(resolveEndpointPlace({ tab: "settings" }, "#endpoint-settings-budget")).toEqual({
      tab: "access",
      section: "budget",
    });
    expect(resolveEndpointPlace({ tab: "settings" }, "#endpoint-settings-privacy")).toEqual({
      tab: "access",
      section: "privacy",
    });
    expect(resolveEndpointPlace({ tab: "settings" }, "#endpoint-settings-runtime")).toEqual({
      tab: "behavior",
      section: "advanced",
    });
    expect(resolveEndpointPlace({ tab: "config" }, "#endpoint-settings-privacy")).toEqual({
      tab: "access",
      section: "privacy",
    });
    // Rename and move open from the ⋯ menu, over Connect.
    expect(resolveEndpointPlace({ tab: "settings" }, "#endpoint-settings-identity")).toEqual({
      tab: "connect",
    });
    expect(resolveEndpointPlace({}, "#endpoint-settings-requests")).toEqual({
      tab: "behavior",
      section: "model",
    });
    // A current link names its own section; the anchor only scrolls.
    expect(
      resolveEndpointPlace({ tab: "behavior", section: "model" }, "#endpoint-settings-budget"),
    ).toEqual({ tab: "behavior", section: "model" });
  });

  it("round-trips through the search string links are built from", () => {
    const place = { tab: "access", section: "privacy" } as const;
    const search = Object.fromEntries(new URLSearchParams(endpointPlaceSearch(place)));
    expect(resolveEndpointPlace(search)).toEqual(place);
  });
});
