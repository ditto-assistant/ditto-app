import { Globe, Mail, MessageCircle } from "lucide-solid"
import { Component } from "solid-js"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { DITTO_AVATAR } from "@/constants"

/**
 * Full-page component shown when the user is in a Tier 1 blocked region.
 * Provides a clear explanation and contact information.
 */
const RegionBlocked: Component = () => {
  return (
    <div class="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card class="w-full max-w-2xl p-8 border-border/40 bg-linear-to-b from-background to-muted/20">
        <div class="flex flex-col items-center text-center space-y-6">
          {/* Icon */}
          <div class="relative">
            <div class="absolute inset-0 bg-orange-500/20 rounded-full blur-xl scale-150" />
            <div class="relative bg-orange-500/10 p-4 rounded-full border border-orange-500/30">
              <Globe class="h-12 w-12 text-orange-500" />
            </div>
          </div>

          {/* Logo */}
          <img src={DITTO_AVATAR} alt="Ditto" class="h-16 w-16 rounded-full" />

          {/* Title */}
          <div class="space-y-2">
            <h1 class="text-3xl font-bold text-foreground">
              Ditto is Not Available in Your Region
            </h1>
            <p class="text-lg text-muted-foreground max-w-md">
              Due to regulatory restrictions, Ditto is currently unavailable in
              your region.
            </p>
          </div>

          {/* Reasons */}
          <div class="bg-muted/50 px-6 py-4 rounded-md border w-full max-w-md text-left">
            <p class="text-sm text-muted-foreground mb-2">
              This may be due to:
            </p>
            <ul class="text-sm text-foreground space-y-1 list-disc list-inside">
              <li>International sanctions regulations</li>
              <li>AI provider service restrictions in your area</li>
            </ul>
          </div>

          <Separator class="bg-border/50" />

          {/* Contact */}
          <div class="space-y-4 w-full max-w-md">
            <p class="text-sm text-muted-foreground">
              If you believe this is an error, please contact us for support:
            </p>
            <div class="flex flex-col gap-3">
              <a
                href="mailto:support@heyditto.ai"
                class="flex items-center gap-3 px-4 py-3 rounded-lg border border-border/50 bg-background/50 hover:bg-muted/60 transition-colors"
              >
                <Mail class="h-5 w-5 text-muted-foreground" />
                <span class="text-sm text-foreground">support@heyditto.ai</span>
              </a>
              <a
                href="https://discord.gg/heyditto"
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center gap-3 px-4 py-3 rounded-lg border border-border/50 bg-background/50 hover:bg-muted/60 transition-colors"
              >
                <MessageCircle class="h-5 w-5 text-muted-foreground" />
                <span class="text-sm text-foreground">discord.gg/heyditto</span>
              </a>
            </div>
          </div>

          <Separator class="bg-border/30" />

          {/* Footer */}
          <p class="text-xs text-muted-foreground/60 pt-2">
            We're working to expand availability to more regions in the future.
          </p>
        </div>
      </Card>
    </div>
  )
}

export default RegionBlocked
