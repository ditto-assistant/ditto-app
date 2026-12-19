import { describe, expect, it } from "vitest";
import { providerLabel } from "./providers";

describe("providerLabel", () => {
  it("names Instant (Bittensor SN46) before the registry catalog loads", () => {
    expect(providerLabel("instant")).toBe("Instant");
    expect(providerLabel("engy")).toBe("Engy");
  });

  it("prefers the registry catalog display name when present", () => {
    expect(providerLabel("instant", [{ slug: "instant", displayName: "Instant" } as never])).toBe(
      "Instant",
    );
  });
});
