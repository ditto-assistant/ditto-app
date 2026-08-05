import { ExternalLink, Globe } from "@/components/v2/V2AppIcons"
import { Component } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { T } from "@/i18n"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"

const NativeBillingLink: Component = () => (
  <Card class="rounded-lg border bg-card/80 shadow-sm">
    <CardHeader class="pb-3">
      <CardTitle class="flex items-center gap-2 text-base">
        <Globe class="h-4 w-4 text-muted-foreground" />
        <T>Billing Through Ditto</T>
      </CardTitle>
      <CardDescription>
        <T>
          Go to heyditto.ai in your browser to manage your Ditto subscription.
        </T>
      </CardDescription>
    </CardHeader>
    <CardContent>
      <Button
        as="a"
        href={DITTO_WEB_USAGE_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="w-full"
      >
        <ExternalLink class="h-4 w-4" />
        <T>Open heyditto.ai</T>
      </Button>
    </CardContent>
  </Card>
)

export default NativeBillingLink
