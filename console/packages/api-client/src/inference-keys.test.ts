import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDitto } from "@heyditto/console-core";
import { inferenceAPI } from "./inference";

vi.mock("@heyditto/console-core", () => ({ fetchDitto: vi.fn() }));

describe("inference key eligibility metadata", () => {
  beforeEach(() => vi.mocked(fetchDitto).mockReset());

  it("preserves the server's session restriction without exposing conversation identifiers", async () => {
    vi.mocked(fetchDitto).mockResolvedValue({
      keys: [
        { id: "bound", sessionBound: true, sessionId: "synthetic-private-conversation" },
        { id: "unbound", sessionBound: false },
        { id: "legacy" },
        { id: "malformed", sessionBound: "true" },
      ],
    });
    const keys = await inferenceAPI.keys("endpoint");
    expect(keys.map((key) => [key.id, key.sessionBound])).toEqual([
      ["bound", true],
      ["unbound", false],
      ["legacy", false],
      ["malformed", false],
    ]);
    expect(keys[0]).not.toHaveProperty("sessionId");
  });
});
