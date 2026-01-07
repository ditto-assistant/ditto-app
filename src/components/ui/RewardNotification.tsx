import {
  Component,
  createEffect,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { cn } from "@/lib/utils"

interface RewardNotificationProps {
  message: string
  onComplete?: () => void
  duration?: number
}

const RewardNotification: Component<RewardNotificationProps> = (props) => {
  const [animationPhase, setAnimationPhase] = createSignal<
    "initial" | "display" | "sucked"
  >("initial")

  createEffect(() => {
    // Phase 1: Start from bottom of top bar
    const startTimer = setTimeout(() => setAnimationPhase("display"), 50)

    // Phase 2: Show for a bit, then get sucked into Ditto icon
    const duration = props.duration ?? 2000
    const displayTimer = setTimeout(() => {
      setAnimationPhase("sucked")
    }, duration * 0.7) // Show for 70% of duration

    // Phase 3: Complete animation and cleanup
    const completeTimer = setTimeout(() => {
      props.onComplete?.()
    }, duration)

    onCleanup(() => {
      clearTimeout(startTimer)
      clearTimeout(displayTimer)
      clearTimeout(completeTimer)
    })
  })

  const getAnimationStyles = () => {
    switch (animationPhase()) {
      case "initial":
        return {
          transform: "translateX(-50%) translateY(40px) scale(0.8)",
          opacity: 0,
        }
      case "display":
        return {
          transform: "translateX(-50%) translateY(0px) scale(1)",
          opacity: 1,
        }
      case "sucked":
        return {
          transform: "translateX(-50%) translateY(-40px) scale(0.2)",
          opacity: 0,
        }
      default:
        return {}
    }
  }

  return (
    <Portal mount={document.body}>
      <div
        class="fixed z-50 pointer-events-none left-1/2 top-20"
        style={{
          ...getAnimationStyles(),
          transition: "all 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)",
        }}
      >
        <div
          class={cn(
            "bg-gradient-to-r from-green-500 to-emerald-500 text-white",
            "px-4 py-2 rounded-full font-semibold text-sm shadow-lg",
            "border border-green-400/50 backdrop-blur-sm",
            "flex items-center gap-2",
            animationPhase() === "sucked" && "animate-pulse"
          )}
        >
          <span class="text-lg">+</span>
          {props.message}
        </div>

        {/* Particle effect when getting sucked */}
        <Show when={animationPhase() === "sucked"}>
          <div class="absolute inset-0 flex items-center justify-center">
            <div class="w-2 h-2 bg-yellow-400 rounded-full animate-ping" />
            <div class="w-1 h-1 bg-green-400 rounded-full animate-ping delay-100 absolute" />
            <div class="w-1 h-1 bg-blue-400 rounded-full animate-ping delay-200 absolute" />
          </div>
        </Show>
      </div>
    </Portal>
  )
}

export default RewardNotification
