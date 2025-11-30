import { useContext, createContext } from "react"
import { useQuery, UseQueryResult } from "@tanstack/react-query"
import { getBalance, Balance } from "@/api/getBalance"
import { useAuth } from "@/hooks/useAuth"

export function useBalance() {
  const context = useContext(BalanceContext)
  if (context === undefined) {
    throw new Error("useBalance must be used within a BalanceProvider")
  }
  return context
}

const BalanceContext = createContext<
  UseQueryResult<Balance, Error> | undefined
>(undefined)

export function BalanceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()

  const balanceQuery = useQuery({
    queryKey: ["balance", user?.uid],
    queryFn: async () => {
      const result = await getBalance()
      if (result.err) {
        throw new Error(result.err)
      }
      if (!result.ok) {
        throw new Error("Unable to get balance")
      }
      return result.ok
    },
    enabled: !!user,
    staleTime: 5 * 60 * 1000, // 5 minutes
    refetchOnWindowFocus: true,
  })

  return (
    <BalanceContext.Provider value={balanceQuery}>
      {children}
    </BalanceContext.Provider>
  )
}
