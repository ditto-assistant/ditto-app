import { type Accessor, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { type CompanyMember, companyAPI, queryKeys } from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  isAuthoritativeQueryError,
  readDirectory,
  type DirectoryPerson,
  useAuth,
  writeDirectory,
} from "@heyditto/console-core";

/** Server cap on `?limit=`; enough for every organization we serve today. */
export const DIRECTORY_PAGE = 2000;

export function toDirectoryPerson(m: CompanyMember): DirectoryPerson {
  return {
    userUid: m.userUid,
    email: m.email,
    name: m.name,
    handle: m.handle,
    role: m.role,
    status: m.status,
  };
}

/**
 * The organization's people directory with stale-while-revalidate semantics:
 * the IndexedDB snapshot answers first (instant local search, works offline),
 * the network refreshes it in the background and rewrites the snapshot.
 * `source` says which one the current list came from.
 */
export function useOrgDirectory(companyId: Accessor<string>) {
  const auth = useAuth();
  const scope = () => JSON.stringify([auth.user()?.userID, companyId()]);
  const [cached, setCached] = createSignal<DirectoryPerson[] | null>(null);
  createEffect(
    on(scope, (id) => {
      setCached(null);
      if (!companyId() || !auth.user()) return;
      let live = true;
      onCleanup(() => {
        live = false;
      });
      void readDirectory(id).then((snapshot) => {
        if (live && snapshot) setCached(snapshot.people);
      });
    }),
  );
  const query = createQuery(() => ({
    queryKey: queryKeys.companyDirectory(companyId()),
    queryFn: async () => {
      const id = companyId();
      const cacheKey = scope();
      const people = (await companyAPI.members(id, { limit: DIRECTORY_PAGE })).map(
        toDirectoryPerson,
      );
      if (scope() === cacheKey) void writeDirectory(cacheKey, people);
      return people;
    },
    enabled: Boolean(companyId()),
    staleTime: 60_000,
  }));
  const retained = createRetainedQuery({ query, scope });
  const denied = () => query.isError && isAuthoritativeQueryError(query.error);
  createEffect(() => {
    if (denied()) setCached(null);
  });
  const people = createMemo<DirectoryPerson[]>(() =>
    denied() ? [] : (retained.data() ?? cached() ?? []),
  );
  const source = (): "network" | "cache" | "none" =>
    denied() ? "none" : retained.data() ? "network" : cached() ? "cache" : "none";
  /** Active member uids, for marking grants and hits as inside the organization. */
  const insiders = createMemo(
    () =>
      new Set(
        people()
          .filter((p) => p.status === "active")
          .map((p) => p.userUid),
      ),
  );
  return { people, source, insiders, query };
}
