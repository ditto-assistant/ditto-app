import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import type { InferenceEndpoint, InferenceKey } from "@heyditto/api-client";
import {
  probeSummary,
  SettingsPrivateRoutingProbe,
  type PrivateProbeCall,
  usableProbeKeys,
} from "./SettingsPrivateRoutingProbe";

afterEach(cleanup);
const call: PrivateProbeCall = {
  status: 200,
  provider: "custom_openai",
  latencyMs: 400,
  ttftMs: null,
  inputTokens: 12,
  outputTokens: 1,
  cachedInputTokens: null,
  receiptCostUsd: null,
  complete: true,
};

describe("private synthetic routing checks", () => {
  it("does not mount or read auth/query state without the owner capability", () => {
    for (const allowed of [undefined, false]) {
      const view = render(() => (
        <SettingsPrivateRoutingProbe
          canManage
          endpoint={{ id: "endpoint", privateUpstreamRoutingAllowed: allowed } as InferenceEndpoint}
        />
      ));
      expect(view.container.textContent).toBe("");
      expect(view.queryByTestId("private-routing-probe")).toBeNull();
      view.unmount();
    }
  });
  it("does not mount for a viewer even when the private owner capability is present", () => {
    const view = render(() => (
      <SettingsPrivateRoutingProbe
        canManage={false}
        endpoint={{ id: "endpoint", privateUpstreamRoutingAllowed: true } as InferenceEndpoint}
      />
    ));
    expect(view.container.textContent).toBe("");
    expect(view.queryByTestId("private-routing-probe")).toBeNull();
  });
  it("filters expired, revoked and session-bound spend keys", () => {
    const base = { id: "active", expiresAt: null, revokedAt: null } as InferenceKey;
    expect(
      usableProbeKeys(
        [
          base,
          { ...base, id: "expired", expiresAt: "2026-10-25T00:00:00Z" },
          { ...base, id: "revoked", revokedAt: "2026-10-25T00:00:00Z" },
          { ...base, id: "malformed", expiresAt: "bad-date" },
          { ...base, id: "session-bound", sessionBound: true },
        ],
        Date.parse("2026-10-27T00:00:00Z"),
      ).map((key) => key.id),
    ).toEqual(["active"]);
  });
  it("keeps missing cache and cost unknown while counting explicit zero receipts", () => {
    const summary = probeSummary({
      startedAt: "2026-10-27T00:00:00Z",
      elapsedMs: 1200,
      calls: [
        call,
        { ...call, cachedInputTokens: 0, receiptCostUsd: 0 },
        { ...call, status: 429, complete: false },
      ],
    });
    expect(summary).toBe("2/3 completed · cache usage reported on 1/2 · cost receipts on 1/2");
  });
  it("does not count semantic stream failures as successful HTTP200 responses", () => {
    expect(
      probeSummary({ startedAt: "", elapsedMs: 1, calls: [{ ...call, complete: false }] }),
    ).toBe("0/1 completed · cache usage reported on 0/0 · cost receipts on 0/0");
  });
});
