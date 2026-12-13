import { describe, expect, it } from "vitest";
import {
  aliasHostnames,
  type CheckRun,
  cloudflareLogsURL,
  isConsolePreviewHost,
  PREVIEW_LINKS_MARKER,
  previewsSettled,
  readWorkerPreviews,
  renderPreviewComment,
} from "./preview-links";

// Copied from the Workers Builds check runs on console PR #111 (956da05d).
function build(worker: string, version: string, overrides: Partial<CheckRun> = {}): CheckRun {
  return {
    name: `Workers Builds: ${worker}`,
    status: "completed",
    conclusion: "success",
    details_url: `https://dash.cloudflare.com/x/workers/services/view/${worker}/production/builds/b`,
    output: {
      summary: [
        "",
        "Build ID: [b](https://dash.cloudflare.com/b)",
        `Script: [${worker}](https://dash.cloudflare.com/s)`,
        `Version ID: ${version}-1076-4b83-99f1-9559cbb4b46f`,
        `Preview URL: https://${version}-${worker}.omni-aura.workers.dev`,
        `Preview Alias URL: https://task-review-ui-polish-20261001-113810-${worker}.omni-aura.workers.dev`,
        "",
      ].join("\n"),
    },
    ...overrides,
  };
}

describe("readWorkerPreviews", () => {
  it("labels console-platform as Developer and console-admin as Admin", () => {
    const previews = readWorkerPreviews([
      build("console-admin", "620d7685"),
      build("console-platform", "9b9d32a6"),
    ]);
    expect(previews.map(({ label, worker }) => [label, worker])).toEqual([
      ["Developer console", "console-platform"],
      ["Admin console", "console-admin"],
    ]);
    expect(previews[0]).toMatchObject({
      state: "success",
      commitURL: "https://9b9d32a6-console-platform.omni-aura.workers.dev",
      aliasURL:
        "https://task-review-ui-polish-20261001-113810-console-platform.omni-aura.workers.dev",
    });
    expect(previewsSettled(previews)).toBe(true);
    expect(aliasHostnames(previews)).toEqual([
      "task-review-ui-polish-20261001-113810-console-platform.omni-aura.workers.dev",
      "task-review-ui-polish-20261001-113810-console-admin.omni-aura.workers.dev",
    ]);
  });

  it("stays pending until both Workers report, and drops URLs from failed builds", () => {
    const pending = readWorkerPreviews([build("console-platform", "9b9d32a6")]);
    expect(pending.map((preview) => preview.state)).toEqual(["success", "pending"]);
    expect(previewsSettled(pending)).toBe(false);
    // One console built and the other still pending: register neither yet.
    expect(aliasHostnames(pending)).toEqual([]);

    const failed = readWorkerPreviews([
      build("console-platform", "9b9d32a6", { status: "in_progress", conclusion: null }),
      build("console-admin", "620d7685", { conclusion: "failure" }),
    ]);
    expect(failed.map((preview) => preview.state)).toEqual(["pending", "failure"]);
    expect(aliasHostnames(failed)).toEqual([]);
  });

  it("marks a Worker with no check run as missing once the wait is over", () => {
    const previews = readWorkerPreviews([build("console-platform", "9b9d32a6")], true);
    expect(previews.map((preview) => preview.state)).toEqual(["success", "missing"]);
    expect(previewsSettled(previews)).toBe(true);
    expect(aliasHostnames(previews)).toEqual([
      "task-review-ui-polish-20261001-113810-console-platform.omni-aura.workers.dev",
    ]);
    expect(renderPreviewComment(previews, { sha: "956da05d", authDomainsEnabled: true })).toContain(
      "(`console-admin`): no build reported for this commit",
    );
  });

  it("links build logs only on the Cloudflare dashboard", () => {
    const [platform] = readWorkerPreviews([
      build("console-platform", "9b9d32a6", { details_url: "https://evil.example/x)[y](z" }),
    ]);
    expect(platform.logsURL).toBeNull();
    expect(cloudflareLogsURL("http://dash.cloudflare.com/x")).toBeNull();
    expect(cloudflareLogsURL("https://dash.cloudflare.com.evil.test/x")).toBeNull();
    expect(cloudflareLogsURL("https://dash.cloudflare.com/x)[y](https://evil.example/")).toBe(
      "https://dash.cloudflare.com/x%29%5By%5D%28https://evil.example/",
    );
    expect(cloudflareLogsURL("https://dash.cloudflare.com/a/b")).toBe(
      "https://dash.cloudflare.com/a/b",
    );
  });

  it("ignores URLs that are not console preview hosts", () => {
    const [platform] = readWorkerPreviews([
      build("console-platform", "9b9d32a6", {
        output: {
          summary:
            "Preview URL: https://evil.example/x\nPreview Alias URL: https://omni-aura.workers.dev",
        },
      }),
    ]);
    expect(platform.commitURL).toBeNull();
    expect(platform.aliasURL).toBeNull();
  });
});

describe("isConsolePreviewHost", () => {
  it("accepts only exact console preview hostnames", () => {
    expect(isConsolePreviewHost("main-console-admin.omni-aura.workers.dev")).toBe(true);
    expect(isConsolePreviewHost("9b9d32a6-console-platform.omni-aura.workers.dev")).toBe(true);
    for (const host of [
      "omni-aura.workers.dev",
      "console-platform.omni-aura.workers.dev",
      "main-console-other.omni-aura.workers.dev",
      "main-console-admin.other.workers.dev",
      "*.omni-aura.workers.dev",
      "main-console-admin.omni-aura.workers.dev.evil.test",
    ]) {
      expect(isConsolePreviewHost(host), host).toBe(false);
    }
  });
});

describe("renderPreviewComment", () => {
  it("names each console with its branch URL and states the sign-in status", () => {
    const previews = readWorkerPreviews([
      build("console-platform", "9b9d32a6"),
      build("console-admin", "620d7685"),
    ]);
    const off = renderPreviewComment(previews, { sha: "956da05d81b9", authDomainsEnabled: false });
    expect(off.startsWith(PREVIEW_LINKS_MARKER)).toBe(true);
    expect(off).toContain(
      "**Developer console** (`console-platform`): https://task-review-ui-polish-20261001-113810-console-platform.omni-aura.workers.dev",
    );
    expect(off).toContain(
      "**Admin console** (`console-admin`): https://task-review-ui-polish-20261001-113810-console-admin.omni-aura.workers.dev",
    );
    expect(off).toContain("Automatic registration is off");
    expect(off).toContain("`956da05d`");

    const on = renderPreviewComment(previews, { sha: "956da05d81b9", authDomainsEnabled: true });
    expect(on).toContain(
      "CI registers `task-review-ui-polish-20261001-113810-console-platform.omni-aura.workers.dev` and `task-review-ui-polish-20261001-113810-console-admin.omni-aura.workers.dev`",
    );

    // Enabled, but nothing to register: never claim a registration.
    const none = renderPreviewComment(
      readWorkerPreviews([
        build("console-platform", "9b9d32a6", { conclusion: "failure" }),
        build("console-admin", "620d7685", { conclusion: "failure" }),
      ]),
      { sha: "956da05d81b9", authDomainsEnabled: true },
    );
    expect(none).not.toContain("CI registers");
    expect(none).toContain("this commit has none yet");
  });
});
