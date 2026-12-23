import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  applyPluginUpdate,
  checkPluginUpdate,
  InstalledPluginSchema,
  installPlugin,
  PluginListSchema,
  type PluginPin,
  type PluginPreviewRequest,
  type PluginScope,
  pluginScopeKey,
  pluginsUrl,
  type PluginUpdateRequest,
  pluginUrl,
  previewPlugin,
  removePlugin,
  setPluginEnabled,
} from "@/api/plugins"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { AuthRequiredError } from "@/types/errors"

/** Every plugin read and write shares this key prefix. */
export const PLUGINS_QUERY_KEY = "plugins"

/** A scope's installs, and the official apps that ship skills. */
export function usePluginList(
  scope: Accessor<PluginScope>,
  enabled: Accessor<boolean> = () => true
) {
  return useDittoQuery({
    queryKey: () => [PLUGINS_QUERY_KEY, pluginScopeKey(scope())],
    url: () => pluginsUrl(scope()),
    schema: PluginListSchema,
    enabled,
    staleTime: 30_000,
    retry: false,
  })
}

/** One install with its plugin outline (author, notices, what was left out). */
export function usePluginInstall(
  id: Accessor<string>,
  scope: Accessor<PluginScope>,
  enabled: Accessor<boolean> = () => true
) {
  return useDittoQuery({
    queryKey: () => [
      PLUGINS_QUERY_KEY,
      pluginScopeKey(scope()),
      "install",
      id(),
    ],
    url: () => pluginUrl(id(), scope()),
    schema: InstalledPluginSchema,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  })
}

function usePrincipal() {
  const auth = useAuth()
  return () => {
    const user = auth.user()
    if (!user) throw new AuthRequiredError()
    return user
  }
}

function useRefreshPlugins() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: [PLUGINS_QUERY_KEY] })
}

/** Reads a location for review. Nothing is stored. */
export function usePreviewPlugin() {
  const principal = usePrincipal()
  return useMutation(() => ({
    mutationFn: (request: PluginPreviewRequest) =>
      previewPlugin(request, principal()),
  }))
}

export function useInstallPlugin() {
  const principal = usePrincipal()
  const refresh = useRefreshPlugins()
  return useMutation(() => ({
    mutationFn: (variables: {
      scope: PluginScope
      install: { pin: PluginPin } | { officialApp: string }
    }) => installPlugin(variables.scope, variables.install, principal()),
    onSuccess: () => refresh(),
  }))
}

export function useSetPluginEnabled() {
  const principal = usePrincipal()
  const refresh = useRefreshPlugins()
  return useMutation(() => ({
    mutationFn: (variables: {
      id: string
      scope: PluginScope
      enabled: boolean
    }) =>
      setPluginEnabled(
        variables.id,
        variables.scope,
        variables.enabled,
        principal()
      ),
    onSuccess: () => refresh(),
  }))
}

export function useRemovePlugin() {
  const principal = usePrincipal()
  const refresh = useRefreshPlugins()
  return useMutation(() => ({
    mutationFn: (variables: { id: string; scope: PluginScope }) =>
      removePlugin(variables.id, variables.scope, principal()),
    onSuccess: () => refresh(),
  }))
}

/** Diffs an install against its upstream. Nothing changes. */
export function useCheckPluginUpdate() {
  const principal = usePrincipal()
  return useMutation(() => ({
    mutationFn: (variables: { id: string; scope: PluginScope }) =>
      checkPluginUpdate(variables.id, variables.scope, principal()),
  }))
}

export function useApplyPluginUpdate() {
  const principal = usePrincipal()
  const refresh = useRefreshPlugins()
  return useMutation(() => ({
    mutationFn: (variables: {
      id: string
      scope: PluginScope
      update: PluginUpdateRequest
    }) =>
      applyPluginUpdate(
        variables.id,
        variables.scope,
        variables.update,
        principal()
      ),
    onSuccess: () => refresh(),
  }))
}
