import { Check } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import { SubscriptionTier } from "@/api/subscriptions"
import PaymentBlockedBanner from "@/components/PaymentBlockedBanner"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { isNativePlatform } from "@/lib/platform"
import { cn } from "@/lib/utils"

interface SubscriptionCardProps {
  tier: SubscriptionTier
  isYearly: boolean
  isSelected: boolean
  authToken: string
  userID: string
  email: string | null
  checkoutURL: string
  className?: string
}

const SubscriptionCard: Component<SubscriptionCardProps> = (props) => {
  const price = () =>
    props.tier.prices.find(
      (p) => p.interval === (props.isYearly ? "year" : "month")
    )

  return (
    <Show when={price()}>
      {(priceValue) => (
        <Card
          class={cn(
            "relative overflow-hidden h-full",
            props.isSelected && "border-primary ring-1 ring-primary",
            props.tier.mostPopular && "border-primary",
            props.className
          )}
        >
          <Show when={props.tier.mostPopular}>
            <div class="absolute top-0 right-0 left-0 bg-primary/10 text-primary text-xs font-semibold text-center py-1">
              Most Popular
            </div>
          </Show>

          <CardHeader class={cn(props.tier.mostPopular && "pt-8")}>
            <CardTitle class="text-xl font-bold">{props.tier.name}</CardTitle>
            <CardDescription>{props.tier.description}</CardDescription>
          </CardHeader>

          <CardContent class="space-y-6">
            <div class="flex items-baseline gap-1">
              <span class="text-3xl font-bold">
                {formatPrice(priceValue().amount)}
              </span>
              <span class="text-muted-foreground text-sm">
                {formatInterval(priceValue().interval)}
              </span>
            </div>

            <ul class="space-y-2">
              <For each={props.tier.features}>
                {(feature) => (
                  <li class="flex items-start">
                    <Check class="h-4 w-4 text-primary mr-2 mt-1 shrink-0" />
                    <span class="text-sm">{feature}</span>
                  </li>
                )}
              </For>
            </ul>
          </CardContent>

          <CardFooter class="pt-4 mt-auto">
            <Show
              when={!isNativePlatform()}
              fallback={
                <PaymentBlockedBanner class="w-full border-none shadow-none" />
              }
            >
              <form action={props.checkoutURL} method="post" class="w-full">
                <input type="hidden" name="user_id" value={props.userID} />
                <input type="hidden" name="email" value={props.email || ""} />
                <input
                  type="hidden"
                  name="base_url"
                  value={window.location.origin}
                />
                <input
                  type="hidden"
                  name="lookup_key"
                  value={priceValue().lookupKey}
                />
                <input
                  type="hidden"
                  name="product_type"
                  value="ditto_subscription"
                />
                <input
                  type="hidden"
                  name="plan_tier"
                  value={props.tier.planTier}
                />
                <input
                  type="hidden"
                  name="authorization"
                  value={`Bearer ${props.authToken}`}
                />
                <Button type="submit" class="w-full" size="lg">
                  SUBSCRIBE NOW
                </Button>
              </form>
            </Show>
          </CardFooter>
        </Card>
      )}
    </Show>
  )
}

export default SubscriptionCard

function formatPrice(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
  }).format(amount)
}

function formatInterval(interval: string) {
  return interval === "year" ? "/yr" : "/mo"
}
