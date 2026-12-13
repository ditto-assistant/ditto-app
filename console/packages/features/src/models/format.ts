import type { CatalogModel } from "@heyditto/api-client";
import { formatUsdPer1M } from "@heyditto/console-core/money";
import { makerLabel } from "./makers";

/**
 * A per-million rate as every other surface prints it (formatUsdPer1M, three
 * significant digits): the picker's "$0.045" is the estimate's "$0.045/M".
 */
function dollars(value: number): string {
  if (value === 0) return "$0";
  return formatUsdPer1M(value).replace(/ \/ 1M$/, "");
}

/** "$3 · $15" (input · output per million tokens), "Free", or "" when unpriced. */
export function modelPriceLabel(model: CatalogModel): string {
  if (model.free) return "Free";
  if (model.inputPerMillion === null || model.outputPerMillion === null) return "";
  return `${dollars(model.inputPerMillion)} · ${dollars(model.outputPerMillion)}`;
}

/** 200000 → "200K", 1048576 → "1M"; "" when unknown. */
export function contextLabel(tokens: number): string {
  if (!tokens || tokens < 1000) return "";
  if (tokens >= 1_000_000) return `${Number((tokens / 1_048_576).toFixed(1))}M`;
  return `${Math.round(tokens / 1000)}K`;
}

/** Lowercased text a query is matched against: name, id, id words, maker. */
export function searchText(model: CatalogModel): string {
  return [model.name, model.id, model.id.replace(/[-/._:]+/g, " "), makerLabel(model.maker)]
    .join(" ")
    .toLowerCase();
}

/**
 * Every whitespace-separated term must appear. Exact and prefix hits on the id
 * or name rank first; ties keep catalog order, which is newest first.
 */
export function rankModels(
  models: readonly CatalogModel[],
  haystack: (model: CatalogModel) => string,
  rawQuery: string,
): CatalogModel[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [...models];
  const terms = query.split(/\s+/);
  const score = (model: CatalogModel) => {
    const id = model.id.toLowerCase();
    const bare = id.slice(id.indexOf("/") + 1);
    const name = model.name.toLowerCase();
    if (id === query || bare === query) return 0;
    if (name === query) return 1;
    if (bare.startsWith(query) || name.startsWith(query) || id.startsWith(query)) return 2;
    return 3;
  };
  return models
    .map((model, index) => ({ model, index }))
    .filter(({ model }) => {
      const text = haystack(model);
      return terms.every((term) => text.includes(term));
    })
    .map((entry) => ({ ...entry, score: score(entry.model) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map(({ model }) => model);
}

/** A typed id worth offering as-is: no spaces, and not already a catalog id. */
export function looksLikeModelId(value: string): boolean {
  return /^[A-Za-z0-9][\w.:@/+-]*$/.test(value.trim());
}
