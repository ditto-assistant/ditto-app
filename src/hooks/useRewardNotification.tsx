import { createSignal, Show } from "solid-js"
import RewardNotification from "@/components/ui/RewardNotification"

interface RewardNotificationState {
  isVisible: boolean
  message: string
}

export const useRewardNotification = () => {
  const [notification, setNotification] = createSignal<RewardNotificationState>(
    {
      isVisible: false,
      message: "",
    }
  )

  const showReward = (message: string) => {
    setNotification({
      isVisible: true,
      message,
    })
  }

  const hideReward = () => {
    setNotification((prev) => ({
      ...prev,
      isVisible: false,
    }))
  }

  const RewardNotificationComponent = () => {
    return (
      <Show when={notification().isVisible}>
        <RewardNotification
          message={notification().message}
          onComplete={hideReward}
          duration={2000}
        />
      </Show>
    )
  }

  return {
    showReward,
    RewardNotificationComponent,
  }
}
