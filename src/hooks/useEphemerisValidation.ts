import { useQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { type MCPServer, validateEphemerisConnection } from "@/api/mcpServers"
import { useAuth } from "@/hooks/useAuth"

/** A free balance check, cached by user and credential configuration version. */
export function useEphemerisValidation(
  server: Accessor<MCPServer | undefined>
) {
  const { user } = useAuth()
  return useQuery(() => {
    const current = server()
    const uid = user()?.uid
    return {
      queryKey: [
        "ephemerisValidation",
        uid,
        current?.id,
        current?.updated_at,
        current?.enabled,
      ],
      enabled: !!uid && current?.enabled === true,
      retry: false,
      staleTime: 60_000,
      refetchOnMount: "always" as const,
      queryFn: async () => {
        if (!current) throw new Error("Connection is unavailable")
        const result = await validateEphemerisConnection(current.id)
        if (result.err || !result.ok)
          throw result.err ?? new Error("Validation failed")
        return result.ok
      },
    }
  })
}
