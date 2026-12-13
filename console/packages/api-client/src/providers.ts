import { fetchDitto } from "@heyditto/console-core";
import type {
  CompanyAllowance,
  CompanyCredits,
  CompanyProviderKey,
  CompanyProviderKeyInput,
  CompanyProviderKeyPatch,
  CompanyProviderKeysResponse,
  CompanyUsageGroup,
  CompanyUsageRow,
  PersonalProviderKey,
  ProviderCatalogEntry,
  ProviderKeyShare,
} from "./types";

const enc = encodeURIComponent;

/** Providers a person or org can hold a key for; registry entries carry param schemas. */
export const providerCatalogAPI = {
  async list(): Promise<ProviderCatalogEntry[]> {
    const res = await fetchDitto<{
      providers?: Array<
        Partial<ProviderCatalogEntry> & { id?: string; docsUrl?: string; displayName?: string }
      >;
    }>("/api/v5/key-storage/providers");
    return (res.providers ?? [])
      .map((p) => ({
        slug: p.slug ?? p.id ?? "",
        displayName: p.displayName ?? p.slug ?? p.id ?? "",
        category: p.category ?? "llm",
        kind: p.kind ?? "vendor",
        status: p.status ?? "active",
        keyType: p.keyType ?? "authorization",
        docsUrl: p.docsUrl ?? "",
        keyPrefixHints: p.keyPrefixHints ?? [],
        paramSchema: p.paramSchema ?? {},
        // Only the registry-backed catalog carries a slug distinct from the legacy id.
        registry: Boolean(p.slug) || Boolean(p.paramSchema),
      }))
      .filter((p) => p.slug !== "" && p.status !== "dead");
  },
};

/** The caller's own provider keys (BYOK), and where they are shared. */
export const personalKeysAPI = {
  async list(): Promise<PersonalProviderKey[]> {
    const res = await fetchDitto<{ keys?: Partial<PersonalProviderKey>[] }>("/api/v5/key-storage");
    return (res.keys ?? []).map((k) => ({
      id: k.id ?? "",
      provider: k.provider ?? "",
      label: k.label ?? "",
      keyHint: k.keyHint ?? "",
      keyType: k.keyType ?? "",
      configured: k.configured ?? Boolean(k.keyHint),
      enabled: k.enabled ?? true,
      metadata: k.metadata ?? {},
    }));
  },
  upsert(input: {
    provider: string;
    key: string;
    keyType?: string;
    templateParams?: Record<string, unknown>;
    baseUrlOverride?: string;
    /** Names a second key for a provider; "" (the default) replaces the original key. */
    label?: string;
  }) {
    return fetchDitto<{ keys?: Partial<PersonalProviderKey>[] }>("/api/v5/key-storage", {
      method: "PUT",
      body: {
        keys: [
          {
            provider: input.provider,
            key: input.key,
            keyType: input.keyType,
            // Registry-aware backends read these; older ones ignore unknown fields.
            templateParams: input.templateParams,
            baseUrlOverride: input.baseUrlOverride,
            label: input.label || undefined,
          },
        ],
      },
    });
  },
  /** `label` picks a provider's second key; "" is the original one. */
  setEnabled(provider: string, enabled: boolean, label = "") {
    return fetchDitto<unknown>("/api/v5/key-storage", {
      method: "PATCH",
      body: { keys: [{ provider, label: label || undefined, enabled }] },
    });
  },
  remove(provider: string, label = "") {
    return fetchDitto<unknown>("/api/v5/key-storage", {
      method: "DELETE",
      body: label ? { providers: [], keys: [{ provider, label }] } : { providers: [provider] },
    });
  },
  async shares(provider: string): Promise<ProviderKeyShare[]> {
    const res = await fetchDitto<{ shares?: Partial<ProviderKeyShare>[] }>(
      `/api/v5/keys/${enc(provider)}/shares`,
    );
    return (res.shares ?? []).map((s) => ({
      companyId: s.companyId ?? "",
      companyName: s.companyName ?? "",
      companySlug: s.companySlug ?? "",
    }));
  },
  share(provider: string, companyId: string) {
    return fetchDitto<unknown>(`/api/v5/keys/${enc(provider)}/share`, {
      method: "POST",
      body: { companyId },
    });
  },
  unshare(provider: string, companyId: string) {
    return fetchDitto<void>(`/api/v5/keys/${enc(provider)}/share/${enc(companyId)}`, {
      method: "DELETE",
    });
  },
};

function normalizeCompanyKey(raw: Partial<CompanyProviderKey>): CompanyProviderKey {
  return {
    id: raw.id ?? "",
    provider: raw.provider ?? "",
    catalogSlug: raw.catalogSlug ?? raw.provider ?? "",
    keyHint: raw.keyHint ?? "",
    keyType: raw.keyType ?? "",
    baseUrlOverride: raw.baseUrlOverride ?? "",
    templateParams: raw.templateParams ?? {},
    source: raw.source ?? "direct",
    sharedFromUid: raw.sharedFromUid ?? "",
    addedByUid: raw.addedByUid ?? "",
    priority: raw.priority ?? 100,
    enabled: raw.enabled ?? true,
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
    lastUsedAt: raw.lastUsedAt ?? null,
  };
}

/** Organization vault, credits, allowances and usage. */
export const companyInferenceAPI = {
  async providerKeys(companyId: string): Promise<CompanyProviderKeysResponse> {
    const res = await fetchDitto<Partial<CompanyProviderKeysResponse>>(
      `/api/v5/companies/${enc(companyId)}/provider-keys`,
    );
    return {
      keys: (res.keys ?? []).map(normalizeCompanyKey),
      events: (res.events ?? []).map((e) => ({
        id: e.id ?? 0,
        keyId: e.keyId ?? "",
        actorUid: e.actorUid ?? "",
        event: e.event ?? "",
        provider: e.provider ?? "",
        meta: e.meta ?? {},
        createdAt: e.createdAt ?? "",
      })),
      canManage: res.canManage ?? false,
    };
  },
  async addProviderKey(companyId: string, input: CompanyProviderKeyInput) {
    return normalizeCompanyKey(
      await fetchDitto<Partial<CompanyProviderKey>>(
        `/api/v5/companies/${enc(companyId)}/provider-keys`,
        { method: "POST", body: input },
      ),
    );
  },
  async patchProviderKey(companyId: string, keyId: string, patch: CompanyProviderKeyPatch) {
    return normalizeCompanyKey(
      await fetchDitto<Partial<CompanyProviderKey>>(
        `/api/v5/companies/${enc(companyId)}/provider-keys/${enc(keyId)}`,
        { method: "PATCH", body: patch },
      ),
    );
  },
  removeProviderKey(companyId: string, keyId: string) {
    return fetchDitto<void>(`/api/v5/companies/${enc(companyId)}/provider-keys/${enc(keyId)}`, {
      method: "DELETE",
    });
  },

  async credits(companyId: string): Promise<CompanyCredits> {
    const res = await fetchDitto<Partial<CompanyCredits>>(
      `/api/v5/companies/${enc(companyId)}/credits`,
    );
    return {
      balanceTokens: res.balanceTokens ?? 0,
      ownerWalletOnly: res.ownerWalletOnly ?? false,
      balanceMillicents: res.balanceMillicents ?? 0,
      allowances: (res.allowances ?? []).map(
        (a): CompanyAllowance => ({
          memberUid: a.memberUid ?? "",
          period: a.period ?? "monthly",
          limitTokens: a.limitTokens ?? null,
          usedTokens: a.usedTokens ?? 0,
          windowStart: a.windowStart ?? "",
          enabled: a.enabled ?? true,
          grantedByUid: a.grantedByUid ?? "",
        }),
      ),
      purchases: res.purchases ?? [],
      canManage: res.canManage ?? false,
    };
  },
  checkout(companyId: string, input: { usd: number; successUrl: string; cancelUrl: string }) {
    return fetchDitto<{ url: string }>(`/api/v5/companies/${enc(companyId)}/credits/checkout`, {
      method: "POST",
      body: input,
    });
  },
  transfer(companyId: string, tokens: number) {
    return fetchDitto<{ balanceTokens: number; transferredTokens: number; paymentId: string }>(
      `/api/v5/companies/${enc(companyId)}/credits/transfer`,
      { method: "POST", body: { tokens } },
    );
  },
  setAllowance(
    companyId: string,
    memberUid: string,
    input: { period: string; limitTokens: number | null; enabled: boolean },
  ) {
    return fetchDitto<Partial<CompanyAllowance>>(
      `/api/v5/companies/${enc(companyId)}/credits/allowances/${enc(memberUid)}`,
      { method: "PUT", body: input },
    );
  },
  clearAllowance(companyId: string, memberUid: string) {
    return fetchDitto<void>(
      `/api/v5/companies/${enc(companyId)}/credits/allowances/${enc(memberUid)}`,
      { method: "DELETE" },
    );
  },
  async usage(companyId: string, groupBy: CompanyUsageGroup): Promise<CompanyUsageRow[]> {
    return (await companyInferenceAPI.usageWindow(companyId, groupBy)).rows;
  },
  /**
   * The rows and the window they cover (backend main returns `from` and
   * `to`, company_credits.go:466; the last month unless asked otherwise).
   * An object, not props on the array: query structural sharing only reuses
   * plain arrays, so extra props would remount every row on each refetch.
   */
  async usageWindow(
    companyId: string,
    groupBy: CompanyUsageGroup,
  ): Promise<{ rows: CompanyUsageRow[]; from: string; to: string }> {
    const res = await fetchDitto<{ rows?: Partial<CompanyUsageRow>[]; from?: string; to?: string }>(
      `/api/v5/companies/${enc(companyId)}/usage?groupBy=${enc(groupBy)}`,
    );
    return {
      from: res.from ?? "",
      to: res.to ?? "",
      rows: (res.rows ?? []).map((r) => ({
        bucket: r.bucket ?? "",
        bucketLabel: r.bucketLabel ?? "",
        bucketKind: r.bucketKind ?? "",
        calls: r.calls ?? 0,
        dittoTokens: r.dittoTokens ?? 0,
        listPriceTokens: r.listPriceTokens ?? 0,
        byokListPriceTokens: r.byokListPriceTokens ?? 0,
        promptTokens: r.promptTokens ?? 0,
        completionTokens: r.completionTokens ?? 0,
      })),
    };
  },
};

/** Human label for the provider ids the backend uses. */
export function providerLabel(provider: string, catalog?: ProviderCatalogEntry[]) {
  const hit = catalog?.find((c) => c.slug === provider);
  if (hit) return hit.displayName;
  switch (provider) {
    case "openrouter":
      return "OpenRouter";
    case "gm":
      return "GM";
    case "openai":
      return "OpenAI";
    case "claude":
    case "anthropic":
      return "Anthropic";
    case "chutes":
      return "Chutes";
    case "engy":
      return "Engy";
    case "instant":
      return "Instant";
    case "google-ai":
    case "google_gemini":
      return "Google Gemini";
    case "custom_openai":
      return "OpenAI-compatible host";
    default:
      return provider;
  }
}
