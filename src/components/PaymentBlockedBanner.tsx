import { Globe } from "lucide-solid"
import { Component } from "solid-js"
import { Card, CardContent } from "@/components/ui/card"
import { DITTO_SUBSCRIBE_URL } from "@/lib/urls"

/**
 * Banner shown on native iOS/Android to inform users that payments
 * must be made through the web app. The link opens the web app directly
 * into the subscription management tab (via DITTO_SUBSCRIBE_URL) — the
 * long redirect URL is hidden behind friendly anchor text.
 */
const PaymentBlockedBanner: Component<{ class?: string }> = (props) => {
  return (
    <Card class={props.class}>
      <CardContent class="flex flex-col items-center text-center gap-3 p-6">
        <Globe class="h-8 w-8 text-muted-foreground" />
        <div class="space-y-1">
          <p class="font-medium text-sm">
            Payments are not available in the mobile app
          </p>
          <p class="text-xs text-muted-foreground">
            Please visit{" "}
            <a
              href={DITTO_SUBSCRIBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="text-primary underline"
            >
              heyditto.ai
            </a>{" "}
            in your browser to manage your subscription and purchase tokens.
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

export default PaymentBlockedBanner
