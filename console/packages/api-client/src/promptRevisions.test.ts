import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ list: [] as Array<[string, unknown]> }));
vi.mock("@heyditto/console-core", () => ({
  fetchDitto: (path: string, options?: unknown) => {
    calls.list.push([path, options]);
    return Promise.resolve({ harness: "codex", revisions: [], verified: true });
  },
}));

import { promptRevisionsAPI } from "./harnessPrompts";

afterEach(() => {
  calls.list = [];
});

const ENDPOINT = "00000000-0000-4000-8000-000000000116";

describe("promptRevisionsAPI", () => {
  it("scopes the history request to one endpoint and harness", async () => {
    await promptRevisionsAPI.list(ENDPOINT, "claude");
    const [path] = calls.list[0]!;
    expect(path).toBe(`/api/v5/inference/endpoints/${ENDPOINT}/prompt-revisions?harness=claude`);
  });

  // The audit log is much less useful if it cannot say a change came from a
  // person in the console rather than a script holding an API key, and the
  // header is the only thing that carries that.
  it("declares the console as the surface on both calls", async () => {
    await promptRevisionsAPI.list(ENDPOINT, "codex");
    await promptRevisionsAPI.revert(ENDPOINT, "codex", 7);
    for (const [, options] of calls.list) {
      const headers = (options as { headers?: Record<string, string> }).headers ?? {};
      expect(headers["X-Ditto-Surface"]).toBe("console");
    }
  });

  it("posts the revision to restore rather than the text to write", async () => {
    await promptRevisionsAPI.revert(ENDPOINT, "codex", 7);
    const [path, options] = calls.list[0]!;
    expect(path).toBe(`/api/v5/inference/endpoints/${ENDPOINT}/prompt-revisions/revert`);
    expect(options).toMatchObject({ method: "POST", body: { harness: "codex", seq: 7 } });
  });
});

// The revision is appended by the endpoint PATCH, not by the history calls, so
// the surface header has to reach THAT request. Asserting the option
// PromptStudio passes proves nothing about what inference.ts sends.
describe("inferenceAPI.update", () => {
  it("puts the surface on the wire, not just in its arguments", async () => {
    const { inferenceAPI } = await import("./inference");
    calls.list = [];
    await inferenceAPI.update("e1", { providerOptions: {} }, { surface: "console" });
    const [, options] = calls.list[0]!;
    const headers = (options as { headers?: Record<string, string> }).headers ?? {};
    expect(headers["X-Ditto-Surface"]).toBe("console");
  });

  it("sends no surface header when none is asked for", async () => {
    const { inferenceAPI } = await import("./inference");
    calls.list = [];
    await inferenceAPI.update("e1", { providerOptions: {} });
    const [, options] = calls.list[0]!;
    expect((options as { headers?: unknown }).headers).toBeUndefined();
  });
});
