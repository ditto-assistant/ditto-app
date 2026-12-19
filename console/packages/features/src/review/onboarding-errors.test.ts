import { expect, it } from "vitest";
import { APIError } from "@heyditto/console-core";
import { reviewSaveProblem } from "./model";

it("shows the plan refusal returned by the server instead of inventing a manager restriction", () => {
  // Production requests dbb7pfnrfp5lqcconri0 and dbb7plvrfp5lqcconts0.
  const problem = "Ditto Review requires an active Flex, Plus, or Pro plan";
  const cause = new APIError(403, "Review is unavailable", "forbidden", { problem });
  expect(reviewSaveProblem(cause)).toBe(problem + ".");
});

it("does not assert a manager role is missing for an unclassified 403", () => {
  const result = reviewSaveProblem(new APIError(403, "Forbidden", "", {}, "req-denied"));
  expect(result).not.toContain("Only workspace managers");
  expect(result).toContain("Reference req-denied.");
});
