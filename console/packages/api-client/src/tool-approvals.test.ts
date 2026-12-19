import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as Array<[string, unknown]>,
  handler: (_path: string): Promise<unknown> => Promise.resolve({}),
}));

vi.mock("@heyditto/console-core", () => {
  class APIError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    APIError,
    fetchDitto: (path: string, options?: unknown) => {
      state.calls.push([path, options]);
      return state.handler(path);
    },
  };
});

import { APIError } from "@heyditto/console-core";
import { approvalDeadline, approvalOutcome, toolApprovalAPI } from "./tool-approvals";

afterEach(() => {
  state.calls = [];
});

describe("toolApprovalAPI.decideMany", () => {
  it("sends one batch and reads each call's own outcome", async () => {
    state.handler = () =>
      Promise.resolve({
        results: [
          { id: "a", approval: { id: "a", status: "applied" } },
          {
            id: "b",
            error: {
              status: 409,
              message: "this approval is no longer pending",
            },
          },
        ],
      });
    const results = await toolApprovalAPI.decideMany(["a", "b"], "approve");
    expect(state.calls).toHaveLength(1);
    const [path, options] = state.calls[0]!;
    expect(path).toBe("/api/v5/tool-approvals/decide");
    expect(options).toMatchObject({
      method: "POST",
      body: { ids: ["a", "b"], decision: "approve" },
    });
    expect(results[0]!.approval?.status).toBe("applied");
    expect(results[1]).toEqual({
      id: "b",
      error: "this approval is no longer pending",
    });
  });

  // The console can deploy before the backend route does.
  it("falls back to one decision per call on a backend without the batch route", async () => {
    state.handler = (path) => {
      if (path === "/api/v5/tool-approvals/decide") {
        return Promise.reject(
          new (APIError as unknown as new (s: number, m: string) => Error)(404, "not found"),
        );
      }
      if (path.endsWith("/b/reject"))
        return Promise.reject(new Error("this approval is no longer pending"));
      return Promise.resolve({ id: path.split("/")[4], status: "rejected" });
    };
    const results = await toolApprovalAPI.decideMany(["a", "b"], "reject");
    expect(state.calls.map(([path]) => path)).toEqual([
      "/api/v5/tool-approvals/decide",
      "/api/v5/tool-approvals/a/reject",
      "/api/v5/tool-approvals/b/reject",
    ]);
    expect(results[0]!.approval?.status).toBe("rejected");
    expect(results[1]).toEqual({
      id: "b",
      error: "this approval is no longer pending",
    });
  });

  it("does not fall back on a real failure", async () => {
    state.handler = () =>
      Promise.reject(new (APIError as unknown as new (s: number, m: string) => Error)(500, "boom"));
    await expect(toolApprovalAPI.decideMany(["a"], "approve")).rejects.toThrow("boom");
    expect(state.calls).toHaveLength(1);
  });
});

// DITTO-1337: an approved call that filed a second confirmation has not run.
describe("approved calls awaiting a second confirmation", () => {
  const confirmation = {
    status: "awaiting_confirmation",
    proposalId: "p1",
    confirmerUid: "u1",
    appName: "jira",
    actionName: "Delete Issue",
    expiresAt: "2026-10-23T02:42:12Z",
    confirmedByUid: "",
    confirmedAt: "",
    approvePath: "/api/v2/users/u1/composio/actions/p1/approve",
    denyPath: "/api/v2/users/u1/composio/actions/p1/deny",
  };

  it("reads the confirmation off the wire and never labels the row as done", async () => {
    state.handler = () =>
      Promise.resolve({
        id: "a",
        status: "awaiting_confirmation",
        resolution: "approved",
        confirmation,
      });
    const row = await toolApprovalAPI.get("a");
    expect(row.confirmation).toEqual(confirmation);
    expect(approvalOutcome(row).label).toBe("needs a second confirmation");
    expect(approvalDeadline(row)).toBe("2026-10-23T02:42:12Z");
  });

  it("answers it only through the server's own connected-app route", async () => {
    state.handler = () => Promise.resolve({});
    const row = { confirmation } as Parameters<typeof toolApprovalAPI.confirmNested>[0];
    await toolApprovalAPI.confirmNested(row, "approve");
    await toolApprovalAPI.confirmNested(row, "deny");
    expect(state.calls.map(([path]) => path)).toEqual([
      confirmation.approvePath,
      confirmation.denyPath,
    ]);

    state.calls = [];
    for (const approvePath of [
      "",
      "https://evil.example/api/v2/users/u1/composio/actions/p1/approve",
      "/api/v5/tool-approvals/a/approve",
    ]) {
      await expect(
        toolApprovalAPI.confirmNested(
          { confirmation: { ...confirmation, approvePath } } as Parameters<
            typeof toolApprovalAPI.confirmNested
          >[0],
          "approve",
        ),
      ).rejects.toThrow();
    }
    expect(state.calls).toEqual([]);
  });
});
