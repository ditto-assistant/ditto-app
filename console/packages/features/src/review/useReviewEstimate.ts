import { createMemo } from "solid-js";
import type { ReviewRun } from "@heyditto/api-client";
import { useModelCatalog } from "../models/ModelPicker";
import { isPriced, reviewEstimateFor, type BudgetEstimate } from "./model";

export interface ReviewEstimateInput {
  /** The repository's runs (any order). */
  runs: readonly ReviewRun[];
  /** The review model the next review will use. */
  model: string;
  budgetUsd: number;
}

/**
 * The one source of every review cost figure on screen: settings, the
 * Autofix consent, Review a pull request and the run page all read it, so
 * the same inputs always show the same "about" and "at most" amounts.
 */
export function useReviewEstimate(input: () => ReviewEstimateInput) {
  const catalog = useModelCatalog();
  const prices = createMemo(() => {
    const { model } = input();
    const row = catalog.index().byId.get(model);
    return row && row.inputPerMillion !== null && row.outputPerMillion !== null
      ? {
          name: row.name || model,
          inputPerMillion: row.inputPerMillion,
          outputPerMillion: row.outputPerMillion,
        }
      : null;
  });
  const estimate = createMemo((): BudgetEstimate | null => {
    const p = prices();
    if (!p) return null;
    const { runs, model, budgetUsd } = input();
    return reviewEstimateFor(runs, p, budgetUsd, model);
  });
  /** Whether the model is priced: true, false, or undefined while unknown (`isPriced`). */
  const priced = () =>
    isPriced({ ready: catalog.ready(), row: catalog.index().byId.get(input().model) });
  return { prices, estimate, ready: catalog.ready, priced };
}
