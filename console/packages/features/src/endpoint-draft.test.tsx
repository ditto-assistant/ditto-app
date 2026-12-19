import { describe, expect, it } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { createEndpointDraft } from "./endpoints/createEndpointDraft";
import {
  ENDPOINT_DETAIL_TABS,
  resolveEndpointActivityView,
  resolveEndpointTab,
} from "./endpoints/endpointTabs";

type Row = { name: string; depth: number; aliases: Array<[string, string]> };

const row = (over: Partial<Row> = {}): Row => ({
  name: "screener",
  depth: 0,
  aliases: [["fast", "openai/gpt-5.6-luna"]],
  ...over,
});

/** Solid queues user effects, so the reconcile lands a tick after the row changes. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(initial = row(), id = "endpoint-1") {
  return createRoot((dispose) => {
    const [source, setSource] = createSignal(initial);
    const [identity, setIdentity] = createSignal(id);
    const draft = createEndpointDraft(source, identity);
    return { draft, setSource, setIdentity, dispose };
  });
}

describe("createEndpointDraft", () => {
  it("adopts a refreshed value for a field nobody edited", async () => {
    const { draft, setSource, dispose } = harness();
    setSource(row({ name: "screener (SN118)" }));
    await settle();
    expect(draft.value("name")).toBe("screener (SN118)");
    expect(draft.dirty()).toBe(false);
    dispose();
  });

  it("keeps the local edit on the edited field while refreshing the others", async () => {
    const { draft, setSource, dispose } = harness();
    draft.set("name", "local draft");
    setSource(row({ name: "remote rename", depth: 7 }));
    await settle();
    expect(draft.value("name")).toBe("local draft");
    expect(draft.value("depth")).toBe(7);
    expect(draft.dirtyKeys()).toEqual(["name"]);
    dispose();
  });

  /**
   * The protection ditto-assistant/backend#2629 asked for: a draft value that
   * merely equals the row is not an edit, so it must not pin the field against
   * a later change.
   */
  it("treats a value typed back to the loaded one as untouched", async () => {
    const { draft, setSource, dispose } = harness();
    draft.set("name", "something else");
    draft.set("name", "screener");
    setSource(row({ name: "remote rename" }));
    await settle();
    expect(draft.value("name")).toBe("remote rename");
    dispose();
  });

  it("compares structurally, so a re-fetched identical list is not an edit", async () => {
    const { draft, setSource, dispose } = harness();
    setSource(row({ aliases: [["fast", "openai/gpt-5.6-luna"]] }));
    await settle();
    expect(draft.dirty()).toBe(false);
    setSource(row({ aliases: [["cheap", "z-ai/glm-5.3-flash"]] }));
    await settle();
    expect(draft.value("aliases")).toEqual([["cheap", "z-ai/glm-5.3-flash"]]);
    dispose();
  });

  it("drops local edits when a different endpoint renders through the same draft", async () => {
    const { draft, setSource, setIdentity, dispose } = harness();
    draft.set("name", "local draft");
    setSource(row({ name: "other endpoint" }));
    setIdentity("endpoint-2");
    await settle();
    expect(draft.value("name")).toBe("other endpoint");
    expect(draft.dirty()).toBe(false);
    dispose();
  });

  it("reset returns every field to the row as it now stands", async () => {
    const { draft, setSource, dispose } = harness();
    draft.set("name", "local draft");
    draft.set("depth", 12);
    setSource(row({ depth: 3 }));
    await settle();
    expect(draft.dirtyKeys()).toEqual(["name", "depth"]);
    draft.reset();
    expect(draft.value("name")).toBe("screener");
    expect(draft.value("depth")).toBe(3);
    expect(draft.dirty()).toBe(false);
    dispose();
  });
});

describe("resolveEndpointTab", () => {
  it("resolves every section the detail view renders", () => {
    for (const tab of ENDPOINT_DETAIL_TABS) expect(resolveEndpointTab(tab)).toBe(tab);
  });

  it("returns undefined rather than a wrong section for anything it does not know", () => {
    for (const value of ["", "nope", undefined, null, 3, {}]) {
      expect(resolveEndpointTab(value)).toBeUndefined();
    }
  });

  /**
   * `?tab=sessions` is linked from the developer overview and is in people's
   * bookmarks. Folding the three read-only reports into Activity must not
   * quietly land those links on Connect.
   */
  it("still opens a link written against a retired section, on the right view", () => {
    for (const [retired, view] of [
      ["sessions", "sessions"],
      ["providers", "providers"],
      ["models", "models"],
    ] as const) {
      expect(resolveEndpointTab(retired)).toBe("activity");
      expect(resolveEndpointActivityView(retired, undefined)).toBe(view);
    }
  });
});

describe("resolveEndpointActivityView", () => {
  it("prefers an explicit view over the one a retired tab implies", () => {
    expect(resolveEndpointActivityView("sessions", "providers")).toBe("providers");
  });

  it("leaves the default in place for a current tab with no view", () => {
    expect(resolveEndpointActivityView("activity", undefined)).toBeUndefined();
    expect(resolveEndpointActivityView("activity", "nope")).toBeUndefined();
  });
});
