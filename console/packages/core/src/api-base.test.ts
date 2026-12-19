import { describe, expect, it } from "vitest";
import {
  appendAPIBase,
  getDittoAppURL,
  getEnvironmentLabel,
  getInferenceBase,
  getPreviewAPIBaseURL,
  isConsolePreviewChannel,
  normalizeAPIBase,
  PREVIEW_API_BASE_OPTIONS,
  previewAPIBaseOptions,
  resolveAPIBase,
} from "./api-base";

describe("API base selection", () => {
  it("routes a console preview to its isolated PR backend without changing production", () => {
    const api = "https://pr-2601-api.heyditto.ai";
    for (const value of [api, "pr-2601-api", "pr-2601-api.heyditto.ai"]) {
      expect(normalizeAPIBase(value)).toBe(api);
    }
    expect(
      resolveAPIBase({
        hostname: "fix-console-platform.omni-aura.workers.dev",
        search: "?apiBase=pr-2601-api",
      }),
    ).toBe(api);
    expect(
      resolveAPIBase({ hostname: "developer.heyditto.ai", search: "?apiBase=pr-2601-api" }),
    ).toBe("https://api.heyditto.ai");
    expect(getEnvironmentLabel(api)).toBe("PR 2601");
    expect(
      getPreviewAPIBaseURL(
        api,
        "https://fix-console-platform.omni-aura.workers.dev/",
      )?.searchParams.get("apiBase"),
    ).toBe("pr-2601-api");
    for (const value of [
      "http://pr-2601-api.heyditto.ai",
      "https://pr-2601-api.heyditto.ai.evil.test",
      "https://pr-2601-api.heyditto.ai:444",
      "https://evil.test@pr-2601-api.heyditto.ai",
      "pr-0-api",
    ]) {
      expect(normalizeAPIBase(value)).toBeNull();
    }
  });
  it("routes a console preview to a backend-only lane the same way", () => {
    const api = "https://be-2598-api.heyditto.ai";
    for (const value of [api, "be-2598-api", "be-2598-api.heyditto.ai"]) {
      expect(normalizeAPIBase(value)).toBe(api);
    }
    expect(
      resolveAPIBase({
        hostname: "feat-router-savings-console-console-platform.omni-aura.workers.dev",
        search: "?apiBase=be-2598-api",
      }),
    ).toBe(api);
    expect(
      resolveAPIBase({ hostname: "developer.heyditto.ai", search: "?apiBase=be-2598-api" }),
    ).toBe("https://api.heyditto.ai");
    expect(getEnvironmentLabel(api)).toBe("Backend PR 2598");
    expect(getDittoAppURL(api)).toBe("https://staging-app.heyditto.ai");
    for (const value of ["be-0-api", "https://be-2598-api.heyditto.ai.evil.test", "ok-2598-api"]) {
      expect(normalizeAPIBase(value)).toBeNull();
    }
  });
  it("accepts only known production and staging aliases", () => {
    for (let number = 2; number <= 8; number += 1) {
      expect(normalizeAPIBase(`staging-api-${number}`)).toBe(
        `https://staging-api-${number}.heyditto.ai`,
      );
    }
    expect(normalizeAPIBase("https://evil.example")).toBeNull();
  });

  it("enables backend selection only on account-scoped preview channels", () => {
    expect(
      isConsolePreviewChannel("feat-console-bootstrap-sso-console-admin.omni-aura.workers.dev"),
    ).toBe(true);
    expect(isConsolePreviewChannel("bd34e934-console-platform.omni-aura.workers.dev")).toBe(true);
    expect(isConsolePreviewChannel("admin.heyditto.ai")).toBe(false);
    expect(isConsolePreviewChannel("console-admin.omni-aura.workers.dev")).toBe(false);
  });

  it("uses query, persisted, then configured defaults on previews", () => {
    const hostname = "branch-console-admin.omni-aura.workers.dev";
    expect(
      resolveAPIBase({
        hostname,
        search: "?apiBase=staging-api-2",
        stored: "staging-api-3",
        previewDefault: "staging-api-8",
      }),
    ).toBe("https://staging-api-2.heyditto.ai");
    expect(
      resolveAPIBase({ hostname, stored: "staging-api-3", previewDefault: "staging-api-8" }),
    ).toBe("https://staging-api-3.heyditto.ai");
    expect(resolveAPIBase({ hostname, previewDefault: "staging-api-8" })).toBe(
      "https://staging-api-8.heyditto.ai",
    );
  });

  it("lets localhost point at any http origin, including a mock API", () => {
    expect(
      resolveAPIBase({ hostname: "localhost", search: "?apiBase=http://localhost:3400" }),
    ).toBe("http://localhost:3400");
    expect(resolveAPIBase({ hostname: "127.0.0.1", stored: "http://localhost:3499" })).toBe(
      "http://localhost:3499",
    );
    expect(resolveAPIBase({ hostname: "localhost", localDefault: "staging-api-2" })).toBe(
      "https://staging-api-2.heyditto.ai",
    );
    expect(resolveAPIBase({ hostname: "localhost" })).toBe("https://api.heyditto.ai");
    expect(getEnvironmentLabel("http://localhost:3400")).toBe("Local 3400");
  });

  it("keeps production console domains pinned to production", () => {
    expect(
      resolveAPIBase({
        hostname: "admin.heyditto.ai",
        search: "?apiBase=staging-api-8",
        stored: "staging-api-7",
        previewDefault: "staging-api-6",
      }),
    ).toBe("https://api.heyditto.ai");
    expect(getPreviewAPIBaseURL("staging-api-8", "https://admin.heyditto.ai/settings")).toBeNull();
  });

  it("builds shareable preview backend URLs", () => {
    expect(
      getPreviewAPIBaseURL(
        "https://staging-api-8.heyditto.ai",
        "https://branch-console-platform.omni-aura.workers.dev/",
      )?.toString(),
    ).toBe("https://branch-console-platform.omni-aura.workers.dev/?apiBase=staging-api-8");
  });

  it("carries staging context across console handoffs", () => {
    const target = appendAPIBase(
      new URL("https://admin.heyditto.ai"),
      "https://staging-api-2.heyditto.ai",
    );
    expect(target.searchParams.get("apiBase")).toBe("https://staging-api-2.heyditto.ai");
  });

  it("sends production inference to the DNS-only host and keeps other backends proxied", () => {
    expect(getInferenceBase("https://api.heyditto.ai")).toBe("https://inference.heyditto.ai");
    expect(getInferenceBase("https://staging-api-2.heyditto.ai")).toBe(
      "https://staging-api-2.heyditto.ai",
    );
    expect(getInferenceBase("http://localhost:3400")).toBe("http://localhost:3400");
  });
});

describe("canonical first-party previews", () => {
  it("pins the matching API over stale production query/storage/defaults", () => {
    expect(
      resolveAPIBase({
        hostname: "pr-2605-platform.heyditto.ai",
        search: "?apiBase=prod",
        stored: "https://api.heyditto.ai",
        previewDefault: "https://pr-1-api.heyditto.ai",
      }),
    ).toBe("https://pr-2605-api.heyditto.ai");
  });
});

// pr-N is a preview driven by a ditto-app PR; be-N is a backend-only lane with no
// frontend of its own. Only pr-N was recognised, so a backend PR could not be QA'd
// from a console at all — which is the case that motivated the tool engine's own
// review.
describe("backend-only preview backends", () => {
  it("accepts be-N in every spelling a link might use", () => {
    for (const value of [
      "be-2548-api",
      "be-2548-api.heyditto.ai",
      "https://be-2548-api.heyditto.ai",
      "HTTPS://BE-2548-API.HEYDITTO.AI",
      "https://be-2548-api.heyditto.ai/",
    ]) {
      expect(normalizeAPIBase(value)).toBe("https://be-2548-api.heyditto.ai");
    }
  });

  // The shape is the whole security boundary: it is matched, never substring-searched.
  it("refuses lookalikes", () => {
    for (const value of [
      "be-2548-api.heyditto.ai.evil.com",
      "https://evil.com/be-2548-api.heyditto.ai",
      "be--api.heyditto.ai",
      "be-2548-share.heyditto.ai",
      "xx-2548-api.heyditto.ai",
    ]) {
      expect(normalizeAPIBase(value)).toBeNull();
    }
  });

  it("labels a backend-only lane by the PR that owns it", () => {
    expect(getEnvironmentLabel("https://be-2548-api.heyditto.ai")).toBe("Backend PR 2548");
    expect(getEnvironmentLabel("https://pr-2548-api.heyditto.ai")).toBe("PR 2548");
  });
});

describe("preview backend selector options", () => {
  it("keeps the known list when pointed at a known backend", () => {
    expect(previewAPIBaseOptions("https://staging-api-3.heyditto.ai")).toEqual([
      ...PREVIEW_API_BASE_OPTIONS,
    ]);
  });

  // Without this the selector on an ephemeral preview shows nine options, none
  // of which is the one in use: the operator cannot see where they are, and any
  // selection is a one-way trip off the preview backend.
  it("prepends the ephemeral backend it is actually using", () => {
    const options = previewAPIBaseOptions("https://be-2548-api.heyditto.ai");
    expect(options[0]).toEqual({
      label: "Backend PR 2548",
      value: "https://be-2548-api.heyditto.ai",
    });
    expect(options).toHaveLength(PREVIEW_API_BASE_OPTIONS.length + 1);
  });
});
