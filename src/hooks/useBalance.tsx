import { useContext, createContext, useState } from "react"
import { useQuery, UseQueryResult } from "@tanstack/react-query"
import { getBalance, Balance, triggerAirdrop } from "@/api/getBalance"
import { useAuth } from "@/hooks/useAuth"
import { useRewardNotification } from "@/hooks/useRewardNotification"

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

const AIRDROP_INTERVAL = 60 * 60 * 1000 // 1 hour

export function BalanceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const { showReward, RewardNotificationComponent } = useRewardNotification()
  const [lastAirdropTime, setLastAirdropTime] = useState<number>(0)

  const balanceQuery = useQuery({
    queryKey: ["balance", user?.uid, lastAirdropTime],
    queryFn: async () => {
      const now = Date.now()
      const shouldTriggerAirdrop = now - lastAirdropTime >= AIRDROP_INTERVAL

      // Trigger airdrop only on periodic interval, not on every refetch
      if (shouldTriggerAirdrop) {
        const airdropRes = await triggerAirdrop()
        if (airdropRes.ok && airdropRes.ok > 0) {
          setLastAirdropTime(now)
          // Show notification immediately after successful airdrop
          showReward(`Reward +${airdropRes.ok}`)
        }
      }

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
    refetchInterval: AIRDROP_INTERVAL, // 1 hour - periodic refetch
  })

  return (
    <BalanceContext.Provider value={balanceQuery}>
      {children}
      <RewardNotificationComponent />
    </BalanceContext.Provider>
  )
}
