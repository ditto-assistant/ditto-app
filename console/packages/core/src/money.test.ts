import { describe, expect, it } from "vitest";
import {
  CREDITS_PER_USD,
  CREDITS_RATE_NOTE,
  creditsTitle,
  describeCredits,
  formatCreditsCompact,
  formatCreditsExact,
  formatCreditsUsd,
  formatRatePer1M,
  formatUsdPer1M,
  formatUsd,
  isUnlimitedCredits,
  millicentsToUsd,
  parseUsdInputToCredits,
  ratePer1MTitle,
  usdToCredits,
} from "./money";

describe("credits ↔ USD", () => {
  it("pins the backend exchange rate: 1B credits = $1", () => {
    expect(CREDITS_PER_USD).toBe(1_000_000_000);
    expect(CREDITS_RATE_NOTE).toBe("1B credits = $1.00");
    expect(usdToCredits(1)).toBe(1_000_000_000);
    expect(usdToCredits(0.002)).toBe(2_000_000);
    expect(usdToCredits(12.4)).toBe(12_400_000_000);
    expect(usdToCredits(Number.NaN)).toBe(0);
    expect(millicentsToUsd(1_240_000)).toBeCloseTo(12.4);
  });

  it("formats USD with two decimals and a sign", () => {
    expect(formatUsd(12.4)).toBe("$12.40");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(1234.567)).toBe("$1,234.57");
    expect(formatUsd(-1)).toBe("-$1.00");
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined, { fallback: "n/a" })).toBe("n/a");
    expect(formatUsd(Number.NaN)).toBe("—");
  });

  it("rounds half a cent up and flags sub-cent amounts", () => {
    expect(formatUsd(0.005)).toBe("$0.01");
    expect(formatUsd(0.0049)).toBe("<$0.01");
    expect(formatUsd(-0.001)).toBe("-<$0.01");
    expect(formatUsd(0.0000229, { precise: true })).toBe("$0.0000229");
    expect(formatUsd(1e-13, { precise: true })).toBe("<$0.000000000001");
    expect(formatUsd(0.001, { precise: true })).toBe("$0.001");
    expect(formatUsd(0.02, { precise: true })).toBe("$0.02");
    expect(formatUsd(0.0105, { precise: true })).toBe("$0.0105");
    expect(formatUsd(0.5, { precise: true })).toBe("$0.50");
  });

  it("derives USD from credits", () => {
    expect(formatCreditsUsd(12_400_000_000)).toBe("$12.40");
    expect(formatCreditsUsd(0)).toBe("$0.00");
    expect(formatCreditsUsd(22_910)).toBe("<$0.01");
    expect(formatCreditsUsd(22_910, { precise: true })).toBe("$0.0000229");
    expect(formatCreditsUsd(null)).toBe("—");
  });

  it("compacts credits to one decimal", () => {
    expect(formatCreditsCompact(12_400_000_000)).toBe("12.4B credits");
    expect(formatCreditsCompact(900_000_000)).toBe("900M credits");
    expect(formatCreditsCompact(5_000)).toBe("5K credits");
    expect(formatCreditsCompact(0)).toBe("0 credits");
    expect(formatCreditsCompact(1_250_000_000_000)).toBe("1.3T credits");
    expect(formatCreditsExact(12_400_000_000)).toBe("12,400,000,000 credits");
    expect(creditsTitle(12_400_000_000)).toBe("12,400,000,000 credits · 1B credits = $1.00");
  });

  it("treats null, -1 and 0 limits as unlimited", () => {
    expect(isUnlimitedCredits(null)).toBe(true);
    expect(isUnlimitedCredits(undefined)).toBe(true);
    expect(isUnlimitedCredits(-1)).toBe(true);
    expect(isUnlimitedCredits(0)).toBe(true);
    expect(isUnlimitedCredits(1)).toBe(false);
    expect(describeCredits(null, { limit: true })).toMatchObject({
      usd: "Unlimited",
      compact: "no limit",
      unlimited: true,
    });
    expect(describeCredits(0, { limit: true }).usd).toBe("Unlimited");
    // A zero balance is a real zero, not "unlimited".
    expect(describeCredits(0)).toMatchObject({
      usd: "$0.00",
      compact: "0 credits",
      unlimited: false,
    });
    expect(describeCredits(2_000_000_000, { limit: true })).toMatchObject({
      usd: "$2.00",
      compact: "2B credits",
      title: "2,000,000,000 credits · 1B credits = $1.00",
    });
  });

  it("quotes provider cost per million tokens", () => {
    expect(formatRatePer1M(1_050)).toBe("$10.50 / 1M");
    expect(formatRatePer1M(1_500)).toBe("$15.00 / 1M");
    expect(formatRatePer1M(0.3)).toBe("$0.003 / 1M");
  });

  it("quotes a stored per-million rate to three significant digits, never re-rounding a price", () => {
    expect(formatUsdPer1M(0.425)).toBe("$0.425 / 1M");
    expect(formatUsdPer1M(4.25)).toBe("$4.25 / 1M");
    expect(formatUsdPer1M(0.0167)).toBe("$0.0167 / 1M");
    expect(formatUsdPer1M(8.399999999999999)).toBe("$8.4 / 1M");
    expect(formatUsdPer1M(21.25)).toBe("$21.25 / 1M");
    expect(formatUsdPer1M(4)).toBe("$4 / 1M");
    expect(formatUsdPer1M(15)).toBe("$15 / 1M");
    expect(formatUsdPer1M(0)).toBe("$0 / 1M");
    expect(formatUsdPer1M(null)).toBe("—");
    expect(formatUsdPer1M(undefined, "not published")).toBe("not published");
    expect(formatRatePer1M(0)).toBe("—");
    expect(formatRatePer1M(null)).toBe("—");
    expect(ratePer1MTitle(1_050)).toBe("$0.0105 per 1k tokens · 1,050 millicents / 1k");
  });

  it("parses a USD field into credits, empty meaning unlimited", () => {
    expect(parseUsdInputToCredits("5")).toBe(5_000_000_000);
    expect(parseUsdInputToCredits("$0.25")).toBe(250_000_000);
    expect(parseUsdInputToCredits("")).toBeNull();
    expect(parseUsdInputToCredits("0")).toBeNull();
    expect(parseUsdInputToCredits("abc")).toBeNull();
    expect(() => parseUsdInputToCredits("0.0000000001")).toThrow(RangeError);
  });
});
