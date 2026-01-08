import { Component } from "solid-js"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

interface SubscriptionToggleProps {
  isYearly: boolean
  onChange: (isYearly: boolean) => void
  class?: string
}

const SubscriptionToggle: Component<SubscriptionToggleProps> = (props) => {
  // Access props directly to maintain SolidJS reactivity (don't destructure!)
  return (
    <div class={cn("flex items-center justify-center", props.class)}>
      <Tabs
        value={props.isYearly ? "yearly" : "monthly"}
        onChange={(value) => props.onChange(value === "yearly")}
        class="w-auto"
      >
        <TabsList class="bg-muted/50 p-1 rounded-lg">
          <TabsTrigger
            value="monthly"
            class={cn(
              "px-4 py-2 text-sm rounded-md transition-all",
              "data-[selected]:bg-background data-[selected]:text-primary data-[selected]:font-semibold data-[selected]:shadow-sm",
              "text-muted-foreground hover:text-foreground"
            )}
          >
            Monthly
          </TabsTrigger>
          <TabsTrigger
            value="yearly"
            class={cn(
              "px-4 py-2 text-sm rounded-md transition-all",
              "data-[selected]:bg-background data-[selected]:text-primary data-[selected]:font-semibold data-[selected]:shadow-sm",
              "text-muted-foreground hover:text-foreground"
            )}
          >
            Annual (Save 20%)
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  )
}

export default SubscriptionToggle
