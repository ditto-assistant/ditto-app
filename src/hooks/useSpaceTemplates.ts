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
 * `unchanged`); failures are raised here, and the publish dialog also lists
 * secret findings inline from the rejected promise.
 */
export function usePublishSpaceTemplate() {
  const t = useT()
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
      onError: (error, input) => {
        notifyError(error, t, {
          operation: input.dryRun
            ? t(msg("Couldn't check what the template will copy"))
            : t(msg("Couldn't publish the template")),
          where: "Settings › Spaces & sharing › Templates",
        })
      },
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

/**
 * One Idempotency-Key per submission. The same inputs asked again (a retry
 * after a network failure, a second click) reuse the key, so the backend
 * replays the first create instead of making a second Space. Different inputs
 * get a new key; `reset` (the dialog reopening, a conflict) starts over.
 */
export function createIdempotencyKeys(
  newKey: () => string = () => crypto.randomUUID()
) {
  let current: { fingerprint: string; key: string } | undefined
  return {
    keyFor(fingerprint: string): string {
      if (!current || current.fingerprint !== fingerprint) {
        current = { fingerprint, key: newKey() }
      }
      return current.key
    },
    reset(): void {
      current = undefined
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
    onSuccess: async (result) => {
      keys.reset()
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
      if (conflict) keys.reset()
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
      const graph = data?.knowledgeGraphs.find((g) => g.appID === space.appID)
      return graph?.alias || space.appID
    },
  }
}
