import React, { createSignal } from "solid-js"
import RewardNotification from "@/components/ui/RewardNotification"

interface RewardNotificationState {
  isVisible: boolean
  message: string
  key: number
}

export const useRewardNotification = () => {
  const [notification, setNotification] = createSignal<RewardNotificationState>(
    {
      isVisible: false,
      message: "",
      key: 0,
    }
  )

  const showReward =
    ((message: string) => {
      setNotification((prev) => ({
        isVisible: true,
        message,
        key: prev.key + 1, // Force re-render for new animations
      }))
    },
    [])

  const hideReward =
    (() => {
      setNotification((prev) => ({
        ...prev,
        isVisible: false,
      }))
    },
    [])

  const RewardNotificationComponent =
    (() => {
      if (!notification.isVisible) return null

      return (
        <RewardNotification
          key={notification.key}
          message={notification.message}
          onComplete={hideReward}
          duration={2000}
        />
      )
    },
    [notification, hideReward])

  return {
    showReward,
    RewardNotificationComponent,
  }
}
