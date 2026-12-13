import { fetchDitto } from "@heyditto/console-core";

/**
 * One model an endpoint can run. `id` is exactly what the gateway accepts as a
 * default model, alias target or route target (`anthropic/claude-sonnet-5`).
 */
export type CatalogModel = {
  id: string;
  name: string;
  /** The maker namespace of the id (`anthropic`), lowercased, without `~`. */
  maker: string;
  /** Unix seconds; 0 when the catalog does not say. */
  created: number;
  contextLength: number;
  /** USD per million tokens; null when the catalog publishes no price. */
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  free: boolean;
  recommended: boolean;
  reasoning: boolean;
  zeroDataRetention: boolean;
};

type RawCatalogModel = {
  id?: string;
  name?: string;
  created?: number;
  contextLength?: number;
  free?: boolean;
  recommended?: boolean;
  zeroDataRetentionSupported?: boolean;
  reasoning?: { supportedEfforts?: string[]; defaultEffort?: string } | null;
  supportedParameters?: string[];
  pricing?: { prompt?: string; completion?: string };
};

/** The catalog prices per token as decimal strings; the picker shows per million. */
function perMillion(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return value * 1_000_000;
}

/** "Anthropic: Claude Sonnet 5" → "Claude Sonnet 5"; the maker is shown by the icon. */
function stripMakerPrefix(name: string): string {
  const colon = name.indexOf(": ");
  return colon > 0 && colon < 24 ? name.slice(colon + 2) : name;
}

export function normalizeCatalogModel(raw: RawCatalogModel): CatalogModel | null {
  const id = raw.id?.trim() ?? "";
  if (!id) return null;
  const slash = id.indexOf("/");
  return {
    id,
    name: stripMakerPrefix(raw.name?.trim() || id),
    // `~openai/gpt-luna-latest` is OpenRouter's moving alias; it is still OpenAI's.
    maker: slash > 0 ? id.slice(0, slash).toLowerCase().replace(/^~/, "") : "",
    created: raw.created ?? 0,
    contextLength: raw.contextLength ?? 0,
    inputPerMillion: perMillion(raw.pricing?.prompt),
    outputPerMillion: perMillion(raw.pricing?.completion),
    free: Boolean(raw.free),
    recommended: Boolean(raw.recommended),
    reasoning:
      Boolean(raw.reasoning?.supportedEfforts?.length) ||
      Boolean(raw.supportedParameters?.includes("reasoning")),
    zeroDataRetention: Boolean(raw.zeroDataRetentionSupported),
  };
}

/**
 * The catalogs whose ids the inference gateway accepts as-is: OpenRouter's
 * (`anthropic/claude-sonnet-5`) and GM's (`gm/fable-5.1`). Both list only
 * tool-capable, currently routeable models, which is the set an agent harness
 * can drive; any other id is still accepted as free text.
 */
const CATALOG_PATHS = ["/api/v5/models/openrouter", "/api/v5/models/gm"];

export const modelCatalogAPI = {
  /** Newest first. Fails only when every catalog fails. */
  async list(): Promise<CatalogModel[]> {
    const results = await Promise.allSettled(
      CATALOG_PATHS.map((path) => fetchDitto<{ models?: RawCatalogModel[] }>(path)),
    );
    const loaded = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (!loaded.length) {
      const failure = results.find((r) => r.status === "rejected");
      throw failure && failure.status === "rejected" ? failure.reason : new Error("No catalog");
    }
    const seen = new Set<string>();
    const out: CatalogModel[] = [];
    for (const res of loaded) {
      for (const raw of res.models ?? []) {
        const model = normalizeCatalogModel(raw);
        if (!model || seen.has(model.id)) continue;
        seen.add(model.id);
        out.push(model);
      }
    }
    return out.sort((a, b) => b.created - a.created);
  },
};
