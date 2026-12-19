import { expect, it } from "vitest";
import {
  draftFromRepository,
  inputFromDraft,
  saveBody,
  reviewWindowText,
  runLimits,
} from "./model";

it("keeps legacy limits fixed and omits an unsupported option", () => {
  const legacy = draftFromRepository({ maxMinutes: 20 });
  expect(legacy.scaleReviewWindow).toBeUndefined();
  expect(inputFromDraft(legacy)).not.toHaveProperty("scaleReviewWindow");
  expect(inputFromDraft(legacy).maxMinutes).toBe(20);
});

it("saves an explicit scale option without increasing the chosen maximum or budget", () => {
  const initial = draftFromRepository({
    maxMinutes: 20,
    budgetCents: 100,
    scaleReviewWindow: false,
  });
  const changed = { ...initial, scaleReviewWindow: true };
  expect(saveBody(initial, initial, changed)).toMatchObject({
    scaleReviewWindow: true,
    maxMinutes: 20,
    budgetCents: 100,
  });
  expect(saveBody(changed, changed, { ...changed, instructions: "Check auth" })).not.toHaveProperty(
    "scaleReviewWindow",
  );
});

it("uses the immutable snapshot for current and archived attempts", () => {
  const settings = {
    maxMinutes: 36,
    configuredMaxMinutes: 45,
    scaleReviewWindow: true,
    changedFiles: 25,
    budgetCents: 100,
  };
  const run = { settings, maxMinutes: 5 };
  expect(runLimits(run)).toEqual({ maxMinutes: 36, budgetCents: 100 });
  expect(reviewWindowText(run)).toBe(
    "Effective review window: 36 minutes (25 changed files; maximum 45 minutes).",
  );
  expect(
    reviewWindowText({ settings: { ...settings, changedFiles: undefined, maxMinutes: 45 } }),
  ).toContain("file count unavailable");
  expect(reviewWindowText({ settings: { maxMinutes: 20 } })).toBe(
    "Effective review window: 20 minutes (fixed).",
  );
  expect(reviewWindowText({ status: "queued" })).toContain("recorded when the run starts");
  expect(reviewWindowText({ status: "completed" })).toContain("wasn't recorded for this attempt");
});

it("does not invent a configured ceiling missing from an attempt snapshot", () => {
  expect(
    reviewWindowText({ settings: { maxMinutes: 36, scaleReviewWindow: true, changedFiles: 25 } }),
  ).toBe("Effective review window: 36 minutes (25 changed files).");
});

it.each([null, 0, 46, 5.5, "45", true, Number.NaN, Number.POSITIVE_INFINITY])(
  "omits an invalid recorded ceiling (%s)",
  (configuredMaxMinutes) => {
    expect(
      reviewWindowText({
        settings: {
          maxMinutes: 36,
          scaleReviewWindow: true,
          changedFiles: 25,
          configuredMaxMinutes,
        },
      }),
    ).toBe("Effective review window: 36 minutes (25 changed files).");
  },
);
