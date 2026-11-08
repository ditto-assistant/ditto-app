import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import type { z } from "zod"
import type { AccessibleKnowledgeGraphsResponseSchema } from "@/api/accessibleKnowledgeGraphs"
import {
  publishSpaceTemplate,
  type PublishTemplateInput,
  type PublishTemplateResponse,
  SPACE_TEMPLATES_PATH,
  SpaceTemplateListSchema,
  spaceTemplatePath,
  type SpawnResult,
  spawnSpaceTemplate,
  type SpawnTemplateInput,
  TemplatePreviewSchema,
  unpublishSpaceTemplate,
  type UnpublishTemplateResponse,
} from "@/api/spaceTemplates"
import { graphAliasMatches } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Result } from "@/types/common"
import { getErrorCode } from "@/types/errors"

/** The list key. Previews nest under it, so one invalidation refreshes both. */
export const SPACE_TEMPLATES_QUERY_KEY = "spaceTemplates"

function unwrap<T>(result: Result<T>): T {
  if (result.err) throw result.err
  return result.ok as T
}

/** Templates the caller manages or that an organization shared with them. */
export function useSpaceTemplates(enabled?: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: SPACE_TEMPLATES_QUERY_KEY,
    url: SPACE_TEMPLATES_PATH,
    schema: SpaceTemplateListSchema,
    staleTime: 30 * 1000,
    enabled,
  })
}

/** One template's latest version: exactly what a spawn would create. */
export function useSpaceTemplate(id: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [SPACE_TEMPLATES_QUERY_KEY, "preview", id()],
    url: () => spaceTemplatePath(id()),
    schema: TemplatePreviewSchema,
    enabled: () => id() !== "",
    staleTime: 30 * 1000,
  })
}

/**
 * Publish, republish or (with `dryRun`) preview a template for a Space the
 * caller manages. The caller reports the outcome (a new version, or
 * `unchanged`) and shows failures in place: the rejected promise carries the
 * error, its reference and any secret findings.
 */
export function usePublishSpaceTemplate() {
  const queryClient = useQueryClient()
  return useMutation<PublishTemplateResponse, Error, PublishTemplateInput>(
    () => ({
      mutationFn: async (input) => unwrap(await publishSpaceTemplate(input)),
      onSuccess: async (data) => {
        if (data.dryRun) return
        await queryClient.invalidateQueries({
          queryKey: [SPACE_TEMPLATES_QUERY_KEY],
        })
      },
      // No toast: the publish dialog shows every failure in place, with
      // its reference, so a second notice would only repeat it.
    })
  )
}

/** Stop offering a template. Spaces made from it are untouched. */
export function useUnpublishSpaceTemplate() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation<UnpublishTemplateResponse, Error, string>(() => ({
    mutationFn: async (id) => unwrap(await unpublishSpaceTemplate(id)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [SPACE_TEMPLATES_QUERY_KEY],
      })
      toast.success(t(msg("Template no longer offered")))
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't stop offering the template")),
        where: "Settings › Spaces & sharing › Templates",
      })
    },
  }))
}

export interface SpawnRequest extends SpawnTemplateInput {
  templateId: string
}

/** How many recent submissions keep their keys. */
const REMEMBERED_SUBMISSIONS = 8

/**
 * One Idempotency-Key per submission. The same inputs asked again (a retry
 * after a network failure, a second click) reuse the key, so the backend
 * replays the first create instead of making a second Space, even after other
 * inputs were tried in between. Different inputs get a new key; `reset` (the
 * dialog reopening, a success, a conflict) starts over.
 */
export function createIdempotencyKeys(
  newKey: () => string = () => crypto.randomUUID()
) {
  const keys = new Map<string, string>()
  return {
    keyFor(fingerprint: string): string {
      let key = keys.get(fingerprint)
      if (key === undefined) {
        key = newKey()
        keys.set(fingerprint, key)
        // Forget the oldest beyond the bound (Map keeps insertion order).
        if (keys.size > REMEMBERED_SUBMISSIONS) {
          keys.delete(keys.keys().next().value as string)
        }
      }
      return key
    },
    /** Forget one submission's key; the others stay. */
    forget(fingerprint: string): void {
      keys.delete(fingerprint)
    },
    reset(): void {
      keys.clear()
    },
  }
}

export function spawnFingerprint(request: SpawnRequest): string {
  return JSON.stringify([
    request.templateId,
    request.name?.trim() ?? "",
    request.companyId ?? "",
    request.version ?? 0,
  ])
}

function spawnBody(request: SpawnRequest): SpawnTemplateInput {
  const name = request.name?.trim()
  return {
    ...(name ? { name } : {}),
    ...(request.companyId ? { companyId: request.companyId } : {}),
    ...(request.version ? { version: request.version } : {}),
  }
}

type SpawnVars = { request: SpawnRequest; idempotencyKey: string }

/**
 * Create a Space from a template. `spawn` resolves with the result (or
 * rejects after the failure has been shown). Retrying the same request, from
 * the dialog or the error's "Try again", sends the same Idempotency-Key;
 * after an idempotency conflict the retry is a new request with a new key.
 * `onSpawned` runs once per created Space, whichever of the two made it.
 */
export function useSpawnSpaceTemplate(
  options: { onSpawned?: (result: SpawnResult) => void } = {}
) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const keys = createIdempotencyKeys()

  const mutation = useMutation<SpawnResult, Error, SpawnVars>(() => ({
    mutationFn: async ({ request, idempotencyKey }) =>
      unwrap(
        await spawnSpaceTemplate(
          request.templateId,
          spawnBody(request),
          idempotencyKey
        )
      ),
    onSuccess: async (result, vars) => {
      // Only this request is done: another submission still in flight
      // keeps its key, so a retry of it replays.
      keys.forget(spawnFingerprint(vars.request))
      const invalidations = [
        queryClient.invalidateQueries({
          queryKey: ["accessibleKnowledgeGraphs"],
        }),
        queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] }),
        queryClient.invalidateQueries({ queryKey: ["entitlements"] }),
        queryClient.invalidateQueries({
          queryKey: [SPACE_TEMPLATES_QUERY_KEY],
        }),
      ]
      if (result.space.ownerCompanyID) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: ["companyGraphs", result.space.ownerCompanyID],
          })
        )
      }
      // The new Space has to be in the access list before switching into it.
      await Promise.all(invalidations)
      options.onSpawned?.(result)
    },
    onError: (error, vars) => {
      // The key now names a different request; the next try needs a new one.
      const conflict = getErrorCode(error) === "idempotency_conflict"
      // Only this request's key: another submission that failed in transit
      // keeps its own, so retrying it still replays.
      if (conflict) keys.forget(spawnFingerprint(vars.request))
      notifyError(error, t, {
        operation: t(msg("Couldn't create the Space")),
        where: "Settings › Spaces & sharing › Templates",
        // Same key: a retry after a lost response replays, never duplicates.
        onRetry: () => {
          const idempotencyKey = conflict
            ? keys.keyFor(spawnFingerprint(vars.request))
            : vars.idempotencyKey
          void mutation.mutate({ ...vars, idempotencyKey }).catch(() => {})
        },
      })
    },
  }))

  return {
    get isPending() {
      return mutation.isPending
    },
    spawn(request: SpawnRequest): Promise<SpawnResult> {
      return mutation.mutate({
        request,
        idempotencyKey: keys.keyFor(spawnFingerprint(request)),
      })
    },
    /** Forget the current key: the next submission is a new request. */
    startOver(): void {
      keys.reset()
    },
    /**
     * The alias to switch into for a Space this created: the access list's
     * alias once it lists the Space, otherwise its app id.
     */
    aliasFor(space: SpawnResult["space"]): string {
      const data = queryClient.getQueryData<
        z.infer<typeof AccessibleKnowledgeGraphsResponseSchema>
      >(["accessibleKnowledgeGraphs", user()?.uid])
      const graph = data?.knowledgeGraphs.find(
        (g) =>
          graphAliasMatches(g.appID, space.appID) ||
          graphAliasMatches(g.alias, space.appID)
      )
      return graph?.alias || space.appID
    },
  }
}
