import { describe, expect, it } from "vitest";
import { formatBytes, formatRelative, initialsOf, slugify, truncateMiddle } from "./format";

describe("format helpers", () => {
  it("slugifies display names into endpoint and handle slugs", () => {
    expect(slugify("Fable · Work")).toBe("fable-work");
    expect(slugify("  Acme Inc!  ")).toBe("acme-inc");
    expect(slugify("x".repeat(80), 64)).toHaveLength(64);
  });

  it("formats relative time with a fallback for empty values", () => {
    const now = Date.UTC(2026, 8, 5, 12, 0, 0);
    expect(formatRelative(null)).toBe("never");
    expect(formatRelative(new Date(now - 20_000), "never", now)).toBe("just now");
    expect(formatRelative(new Date(now - 3 * 86_400_000), "never", now)).toBe("3 days ago");
  });

  it("formats bytes and initials", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(412_000)).toBe("402 KB");
    expect(initialsOf("Pat Lee")).toBe("PL");
    expect(initialsOf("")).toBe("?");
    for (let max = 0; max < 10; max++)
      expect(truncateMiddle("abcdefghij", max).length).toBeLessThanOrEqual(max);
    expect(truncateMiddle("5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002", 12)).toBe("5f1c9…f0002");
  });
});

describe("formatRelative calendar days", () => {
  it("preserves a short countdown across midnight", () => {
    const now = new Date(2026, 0, 1, 23, 55).getTime();
    expect(formatRelative(new Date(now + 25 * 60_000), "never", now)).toBe("in 25 minutes");
  });
  it("counts days by the calendar across a month boundary", () => {
    const now = new Date(2026, 0, 1, 0, 4).getTime();
    expect(formatRelative(new Date(2025, 11, 30, 22, 0), "never", now)).toBe("2 days ago");
    expect(formatRelative(new Date(2025, 11, 31, 22), "never", now)).toBe("yesterday");
    const evening = new Date(2026, 0, 1, 20, 0).getTime();
    expect(formatRelative(new Date(2025, 11, 31, 10, 0), "never", evening)).toBe("yesterday");
  });
});
