import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import { useQueryClient } from "@tanstack/solid-query";
import type { Accessor } from "solid-js";
import {
  accountAPI,
  companyAPI,
  graphAPI,
  inferenceAPI,
  queryKeys,
  RESOURCE_APP,
  RESOURCE_COMPANY,
  RESOURCE_DEDICATED_GRAPH,
  RESOURCE_INFERENCE_ENDPOINT,
  usageFor,
} from "@heyditto/api-client";
import type { Company } from "@heyditto/api-client";

export function useAuthScopedQuery<T>(
  query: Parameters<typeof createRetainedQuery<T>>[0]["query"],
  resourceScope: Accessor<unknown> = () => undefined,
) {
  const auth = useAuth();
  return createRetainedQuery({
    query,
    scope: () => JSON.stringify([auth.user()?.userID, resourceScope()]),
  });
}

export function useCompanies() {
  return createQuery(() => ({
    queryKey: queryKeys.companies,
    queryFn: companyAPI.list,
    staleTime: 30_000,
  }));
}

export type CompanyList = Accessor<Company[]> & {
  isReady: Accessor<boolean>;
  isSuccess: Accessor<boolean>;
  isPending: Accessor<boolean>;
  error: Accessor<unknown | undefined>;
  refetch: () => unknown;
};

/** Auth-scoped companies retained across same-account query resets. */
export function useCompanyList(): CompanyList {
  const auth = useAuth();
  const query = useCompanies();
  const retained = createRetainedQuery({
    query,
    scope: () => auth.user()?.userID,
  });
  const list = (() => retained.data() ?? []) as CompanyList;
  return Object.assign(list, {
    isReady: retained.isReady,
    isSuccess: retained.isSuccess,
    isPending: retained.isPending,
    error: retained.error,
    refetch: retained.refetch,
  });
}

export function useEntitlements() {
  return createQuery(() => ({
    queryKey: queryKeys.entitlements,
    queryFn: accountAPI.entitlements,
    staleTime: 60_000,
  }));
}

export function useUsage() {
  const auth = useAuth();
  const query = useEntitlements();
  const retained = createRetainedQuery({
    query,
    scope: () => auth.user()?.userID,
  });
  return {
    query,
    isReady: retained.isReady,
    isSuccess: retained.isSuccess,
    error: retained.error,
    graphs: () => usageFor(retained.data(), RESOURCE_DEDICATED_GRAPH),
    apps: () => usageFor(retained.data(), RESOURCE_APP),
    companies: () => usageFor(retained.data(), RESOURCE_COMPANY),
    endpoints: () => usageFor(retained.data(), RESOURCE_INFERENCE_ENDPOINT),
    tier: () => retained.data()?.tier ?? 0,
  };
}

export function useMCPTools() {
  return createQuery(() => ({
    queryKey: queryKeys.mcpTools,
    queryFn: graphAPI.mcpTools,
    staleTime: 5 * 60_000,
  }));
}

export function useInferenceTools() {
  return createQuery(() => ({
    queryKey: queryKeys.inferenceTools,
    queryFn: inferenceAPI.tools,
    staleTime: 5 * 60_000,
  }));
}

export function useIncomingTransfers() {
  return createQuery(() => ({
    queryKey: queryKeys.incomingTransfers,
    queryFn: graphAPI.incomingTransfers,
  }));
}

export function useMyInvitations() {
  return createQuery(() => ({
    queryKey: queryKeys.myInvitations,
    queryFn: companyAPI.myInvitations,
  }));
}

export function useJoinOptions() {
  return createQuery(() => ({ queryKey: queryKeys.joinOptions, queryFn: companyAPI.joinOptions }));
}

/** Invalidate several query keys at once after a mutation. */
export function useInvalidate() {
  const client = useQueryClient();
  return (...keys: ReadonlyArray<readonly unknown[]>) =>
    Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
}
