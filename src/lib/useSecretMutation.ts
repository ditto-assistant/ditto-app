import { useMutation, type UseMutationOptions } from "@tanstack/solid-query"

// How long the mutation cache keeps a finished request, instead of the default
// five minutes. Zero would re-arm a timer constantly while one is in flight.
const FINISHED_GC_MS = 1000

/**
 * `useMutation` for requests that carry or return a passphrase, recovery code
 * or secret value. A mutation normally keeps its variables and result in the
 * cache and on the hook after it finishes. This one drops both, so the result
 * and error are available only from the promise that `mutate` returns.
 */
export function useSecretMutation<TData, TError, TVariables>(
  options: () => Omit<
    ReturnType<UseMutationOptions<TData, TError, TVariables>>,
    "gcTime"
  >
) {
  const mutation = useMutation<TData, TError, TVariables>(() => ({
    ...options(),
    gcTime: FINISHED_GC_MS,
  }))
  return {
    mutate: (variables: TVariables): Promise<TData> => {
      const promise = mutation.mutate(variables)
      void promise.then(mutation.reset, mutation.reset)
      return promise
    },
    get isPending() {
      return mutation.isPending
    },
  }
}
