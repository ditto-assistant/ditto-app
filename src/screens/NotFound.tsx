import { Home } from "lucide-solid"
import { buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { createEffect, createMemo, onCleanup } from "solid-js"
import { msg, T, useT } from "@/i18n"
import {
  composeDocumentTitle,
  DEFAULT_DOCUMENT_TITLE,
} from "@/lib/documentTitle"
import { cn } from "@/lib/utils"

/** A link to a path the app does not have, shown instead of opening home. */
export default function NotFound() {
  const t = useT()
  // The page names the tab too (WCAG 2.4.2), as each shell view does: it
  // renders in place of the shell, whose own title effect is gone here.
  const documentTitle = createMemo(() =>
    composeDocumentTitle([t(msg("Page not found"))])
  )
  createEffect(documentTitle, (title) => {
    if (document.title !== title) document.title = title
  })
  onCleanup(() => {
    document.title = DEFAULT_DOCUMENT_TITLE
  })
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
