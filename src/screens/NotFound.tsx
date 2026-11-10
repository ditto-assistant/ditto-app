import { Home } from "lucide-solid"
import { buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

/** A link to a path the app does not have, shown instead of opening home. */
export default function NotFound() {
  return (
    <main class="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card class="w-full max-w-md p-8">
        <div class="flex flex-col items-center text-center space-y-4">
          <h1 class="text-2xl font-semibold text-foreground">
            <T>Page not found</T>
          </h1>
          <p class="text-sm text-muted-foreground">
            <T>This link doesn't go anywhere in Ditto.</T>
          </p>
          <a href="/" class={cn(buttonVariants(), "gap-2")}>
            <Home class="size-4" aria-hidden="true" />
            <T>Go to Ditto home</T>
          </a>
        </div>
      </Card>
    </main>
  )
}
