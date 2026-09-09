import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  enrolGraphEncryption,
  GraphEncryptionSchema,
  setGraphEmbeddingEncryption,
  setGraphEncryptionTier,
  setGraphSubjectTextEncryption,
} from "@/api/memoryEncryption"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * A graph's encryption state.
 *
 * Function-form queryKey and url so the query tracks the accessor: this panel
 * stays mounted across graph switches, and a statically captured id would keep
 * showing graph A's state while the buttons acted on graph B — the same bug
 * useGraphShares documents.
 */
export function useGraphEncryption(kgID: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["graphEncryption", kgID()],
    url: () => `/api/v5/graphs/${encodeURIComponent(kgID())}/encryption`,
    schema: GraphEncryptionSchema,
    enabled: () => kgID().length > 0,
    // Short, because the backfill state moves on its own while the user is
    // watching it. No fallback: this is a content surface, and "not enrolled"
    // must not be indistinguishable from "the request failed" (see AGENTS.md).
    staleTime: 10 * 1000,
  })
}

/** Invalidate one graph's encryption state after a mutation. */
function invalidate(
  queryClient: ReturnType<typeof useQueryClient>,
  kgID: string
) {
  void queryClient.invalidateQueries({ queryKey: ["graphEncryption", kgID] })
}

export function useEnrolGraphEncryption(kgID: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (passphrase: string) => {
      const result = await enrolGraphEncryption(kgID(), passphrase)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate(queryClient, kgID())
      toast.success("Encryption is on for this graph")
    },
    onError: (error: Error) => toast.error(error.message),
  }))
}

export function useSealSubjectText(kgID: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async () => {
      const result = await setGraphSubjectTextEncryption(kgID())
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate(queryClient, kgID())
      toast.success("Concept names are encrypted for this graph")
    },
    onError: (error: Error) => toast.error(error.message),
  }))
}

export function useSealEmbeddings(kgID: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async () => {
      const result = await setGraphEmbeddingEncryption(kgID())
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate(queryClient, kgID())
      toast.success("Embeddings are encrypted for this graph")
    },
    onError: (error: Error) => toast.error(error.message),
  }))
}

/**
 * Move the graph between tiers.
 *
 * The caller passes the consequence ids it actually rendered. Threading them
 * through rather than deriving them here is deliberate: the backend refuses the
 * request unless every id is present, so a screen that failed to show the list
 * cannot seal a graph by accident.
 */
export function useSetEncryptionTier(kgID: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      tier: "standard" | "sealed"
      acknowledged: string[]
    }) => {
      const result = await setGraphEncryptionTier(
        kgID(),
        input.tier,
        input.acknowledged
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, input) => {
      invalidate(queryClient, kgID())
      toast.success(
        input.tier === "sealed"
          ? "This graph is sealed. It can only be read while you are signed in."
          : "This graph is back on the standard tier"
      )
    },
    onError: (error: Error) => toast.error(error.message),
  }))
}
