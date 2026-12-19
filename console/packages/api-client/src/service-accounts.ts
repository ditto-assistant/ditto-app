import { fetchDitto } from "@heyditto/console-core";
import type {
  ReattributeInput,
  ReattributeResult,
  ServiceAccount,
  ServiceAccountInput,
} from "./types";

const enc = encodeURIComponent;

function normalize(raw: Partial<ServiceAccount>): ServiceAccount {
  return {
    id: raw.id ?? "",
    serviceUid: raw.serviceUid ?? "",
    companyId: raw.companyId ?? "",
    ownerUid: raw.ownerUid ?? "",
    name: raw.name ?? "",
    description: raw.description ?? "",
    status: raw.status ?? "active",
    createdByUid: raw.createdByUid ?? "",
    liveKeys: raw.liveKeys ?? 0,
    spendLimitTokens: raw.spendLimitTokens ?? null,
    spendPeriod: raw.spendPeriod ?? "never",
    spentTokens: raw.spentTokens ?? 0,
    createdAt: raw.createdAt ?? "",
    disabledAt: raw.disabledAt ?? null,
  };
}

/** Service accounts: `GET/POST /api/v5/service-accounts`, `PATCH/DELETE /api/v5/service-accounts/{id}`. */
export const serviceAccountAPI = {
  /** Organization accounts with `companyId`; the caller's personal ones without. */
  async list(companyId = ""): Promise<ServiceAccount[]> {
    const query = companyId ? `?company=${enc(companyId)}` : "";
    const res = await fetchDitto<{ serviceAccounts?: Partial<ServiceAccount>[] }>(
      `/api/v5/service-accounts${query}`,
    );
    return (res.serviceAccounts ?? []).map(normalize);
  },
  async create(input: ServiceAccountInput) {
    return normalize(
      await fetchDitto<Partial<ServiceAccount>>("/api/v5/service-accounts", {
        method: "POST",
        body: input,
      }),
    );
  },
  async update(id: string, input: ServiceAccountInput) {
    return normalize(
      await fetchDitto<Partial<ServiceAccount>>(`/api/v5/service-accounts/${enc(id)}`, {
        method: "PATCH",
        body: input,
      }),
    );
  },
  /** Re-attribute the caller's own recorded usage on an endpoint to this account. */
  async reattribute(id: string, input: ReattributeInput): Promise<ReattributeResult> {
    const res = await fetchDitto<Partial<ReattributeResult>>(
      `/api/v5/service-accounts/${enc(id)}/reattribute`,
      { method: "POST", body: input },
    );
    return {
      since: res.since ?? "",
      until: res.until ?? "",
      sessions: res.sessions ?? 0,
      savings: res.savings ?? 0,
      calls: res.calls ?? 0,
      spend: res.spend ?? 0,
    };
  },
  /** Disables the account, revokes its live keys and detaches it from endpoints. */
  async disable(id: string) {
    return normalize(
      await fetchDitto<Partial<ServiceAccount>>(`/api/v5/service-accounts/${enc(id)}`, {
        method: "DELETE",
      }),
    );
  },
};
