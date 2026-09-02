import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createCryptoDepositAddress,
  CRYPTO_DEPOSIT_URL,
  CryptoDepositStatusSchema,
} from "@/api/cryptoPayments"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const CRYPTO_DEPOSIT_QUERY_KEY = "crypto-deposit"

/** Poll cadence while a provisioned address is on screen (≈ one finalized block). */
export const CRYPTO_DEPOSIT_POLL_MS = 15_000

/**
 * The caller's crypto deposit status: address, live quote and history. Each
 * fetch asks the backend to reconcile the address against the chain first
 * (throttled server-side), so polling this is what makes a deposit show up
 * within about a block of finalizing.
 */
export function useCryptoDeposit() {
  return useDittoQuery({
    queryKey: CRYPTO_DEPOSIT_QUERY_KEY,
    url: CRYPTO_DEPOSIT_URL,
    schema: CryptoDepositStatusSchema,
    staleTime: 10_000,
    refetchInterval: (query) => {
      const data = query.state.data
      return data?.enabled && data.address ? CRYPTO_DEPOSIT_POLL_MS : false
    },
  })
}

/** Provision the caller's deposit address (idempotent) and refresh the status. */
export function useCreateCryptoDepositAddress() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: () => createCryptoDepositAddress(),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [CRYPTO_DEPOSIT_QUERY_KEY],
      })
    },
  }))
}
