import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import {
  enableGraphEncryption,
  encryptionPollInterval,
  enrolGraphEncryption,
  type GraphEncryption,
  GraphEncryptionSchema,
  hideGraphSearchData,
  setGraphEmbeddingEncryption,
  setGraphSubjectTextEncryption,
  unsealGraphEncryption,
} from "@/api/memoryEncryption"
import type { WalletUnlockProof } from "@/api/secrets"
import { memoryEncryptionErrorMessage } from "@/api/memoryEncryptionErrors"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Result } from "@/types/common"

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
    // No fallback: this is a content surface, and "not enrolled" must not be
    // indistinguishable from "the request failed" (see AGENTS.md).
    staleTime: 10 * 1000,
    // The backfill moves on its own while the user watches, and the headline
    // is driven by it — so poll while it does, and stop the moment it does not.
    refetchInterval: (query) => encryptionPollInterval(query.state.data),
  })
}

/** Re-read one graph's encryption state (e.g. after a vault is created). */
export function useInvalidateGraphEncryption() {
  const queryClient = useQueryClient()
  return (kgID: string) =>
    void queryClient.invalidateQueries({ queryKey: ["graphEncryption", kgID] })
}

/**
 * One encryption mutation.
 *
 * The graph id is a mutation VARIABLE, captured when the user started the
 * action, not read from the panel's accessor when the request fires. Every
 * one-way action here goes through a confirmation dialog first; reading the
 * accessor after the dialog would let a graph switch in between apply graph
 * A's confirmed, irreversible choice to graph B.
 */
function useEncryptionMutation<TVars extends { kgID: string }>(
  run: (vars: TVars) => Promise<Result<GraphEncryption>>,
  successMessage: () => string
) {
  const t = useT()
  const invalidate = useInvalidateGraphEncryption()
  return useMutation(() => ({
    mutationFn: async (vars: TVars) => {
      const result = await run(vars)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => toast.success(successMessage()),
    onError: (error: Error) =>
      toast.error(memoryEncryptionErrorMessage(error, t)),
    // Settled, not success: a refusal such as backfill_in_progress or
    // already_enrolled means the state on screen is stale too.
    onSettled: (_data, _error, vars) => invalidate(vars.kgID),
  }))
}

export type GraphEncryptionUnlockVars =
  | { kgID: string; passphrase: string; walletProof?: never }
  | { kgID: string; walletProof: WalletUnlockProof; passphrase?: never }

export function useEnrolGraphEncryption() {
  const t = useT()
  return useEncryptionMutation(
    (vars: GraphEncryptionUnlockVars) =>
      enrolGraphEncryption(
        vars.kgID,
        vars.walletProof
          ? { walletProof: vars.walletProof }
          : { passphrase: vars.passphrase ?? "" }
      ),
    () => t(msg("Encryption is on for this graph"))
  )
}

export function useEnableGraphEncryption() {
  const t = useT()
  return useEncryptionMutation(
    (vars: GraphEncryptionUnlockVars) =>
      enableGraphEncryption(
        vars.kgID,
        vars.walletProof
          ? { walletProof: vars.walletProof }
          : { passphrase: vars.passphrase ?? "" }
      ),
    () => t(msg("Encryption started. You can keep using this Memory."))
  )
}

export function useSealSubjectText() {
  const t = useT()
  return useEncryptionMutation(
    (vars: { kgID: string }) => setGraphSubjectTextEncryption(vars.kgID),
    () => t(msg("Concept names are encrypted for this graph"))
  )
}

export function useSealEmbeddings() {
  const t = useT()
  return useEncryptionMutation(
    (vars: { kgID: string }) => setGraphEmbeddingEncryption(vars.kgID),
    () => t(msg("Embeddings are encrypted for this graph"))
  )
}

export function useHideSearchData() {
  const t = useT()
  return useEncryptionMutation(
    (vars: { kgID: string }) => hideGraphSearchData(vars.kgID),
    () => t(msg("Search privacy update started. Check its status below."))
  )
}

/** Unseal only. Sealing is not offered, so there is no hook that asks for it. */
export function useUnsealGraph() {
  const t = useT()
  return useEncryptionMutation(
    (vars: { kgID: string }) => unsealGraphEncryption(vars.kgID),
    () => t(msg("This graph is back on the standard tier"))
  )
}
