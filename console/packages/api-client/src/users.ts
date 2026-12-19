import { fetchDitto } from "@heyditto/console-core";
import type { UserSearchHit } from "./types";

/** People lookup for grant and transfer forms. */
export const userAPI = {
  /**
   * Global @handle / name prefix search (exact match on email), each hit
   * flagged `external` relative to `companyId` — or, without one, relative to
   * every organization the caller belongs to. Under two characters the server
   * answers an empty list.
   */
  async search(
    query: string,
    options: { companyId?: string; limit?: number } = {},
  ): Promise<UserSearchHit[]> {
    const params = new URLSearchParams({ q: query });
    if (options.companyId) params.set("company", options.companyId);
    if (options.limit) params.set("limit", String(options.limit));
    const res = await fetchDitto<{ users?: Partial<UserSearchHit>[] }>(
      `/api/v5/users/search?${params.toString()}`,
    );
    return (res.users ?? []).map((u) => ({
      uid: u.uid ?? "",
      handle: u.handle ?? "",
      name: u.name ?? "",
      email: u.email ?? "",
      external: u.external ?? true,
    }));
  },
};
