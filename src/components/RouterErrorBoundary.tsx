import { useNavigate } from "@solidjs/router"
import { AlertTriangle, Bug, ExternalLink, Home } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  ErrorBoundary,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

interface RouterErrorBoundaryProps {
  children: JSX.Element
}

export function RouterErrorBoundary(props: RouterErrorBoundaryProps) {
  const navigate = useNavigate()

  const fallback = (error: Error, reset: () => void) => {
    const getErrorMessage = (): string => {
      if (error instanceof Error) {
        return error.message
      }
      if (typeof error === "string") {
        return error
      }
      return "Unknown routing error"
    }

    const getErrorDetails = () => {
      if (error instanceof Error) {
        return {
          type: "Navigation Error",
          message: error.message,
          stack: error.stack,
        }
      }
      return {
        type: "Unknown Error",
        details: String(error),
      }
    }

    const handleGoHome = () => {
      reset()
      navigate("/", { replace: true })
    }

    const handleReload = () => {
      reset()
    }

    const handleReportIssue = () => {
      const issueTitle = encodeURIComponent(
        `Routing Error: ${getErrorMessage()}`
      )

      let errorInfo = ""
      if (error instanceof Error) {
        errorInfo = `**Error Message:**
\`${error.message}\`

**Stack Trace:**
\`\`\`
${error.stack || "No stack trace available"}
\`\`\``
      } else {
        errorInfo = `**Error Details:**
\`${String(error)}\``
      }

      const issueBody = encodeURIComponent(
        `## Routing Error Report

${errorInfo}

**Browser Information:**
- User Agent: ${navigator.userAgent}
- URL: ${window.location.href}
- Timestamp: ${new Date().toISOString()}

**Steps to Reproduce:**
1. [Please describe the navigation or routing action that led to this error]

**Expected Behavior:**
[Please describe what you expected to happen during navigation]

**Actual Behavior:**
The routing failed with the error shown above.`
      )

      const issueURL = `https://github.com/ditto-assistant/ditto-app/issues/new?title=${issueTitle}&body=${issueBody}&labels=bug,routing`
      window.open(issueURL, "_blank", "noopener,noreferrer")
    }

    console.error("Router error caught:", error)

    const [errorId] = createSignal(Date.now().toString(36).toUpperCase())

    return (
      <div class="min-h-screen flex items-center justify-center p-4 bg-background">
        <Card class="w-full max-w-2xl p-8 border-destructive/20 bg-linear-to-b from-background to-muted/20">
          <div class="flex flex-col items-center text-center space-y-6">
            {/* Error Icon */}
            <div class="relative">
              <div class="absolute inset-0 bg-destructive/20 rounded-full blur-xl scale-150" />
              <div class="relative bg-destructive/10 p-4 rounded-full border border-destructive/30">
                <AlertTriangle class="h-12 w-12 text-destructive" />
              </div>
            </div>

            {/* Error Title */}
            <div class="space-y-2">
              <h1 class="text-3xl font-bold text-foreground">
                Something Went Wrong
              </h1>
              <p class="text-lg text-muted-foreground max-w-md">
                We encountered a navigation error. Let's get you back on track.
              </p>
            </div>

            {/* Error Message */}
            <div class="bg-muted/50 px-4 py-2 rounded-md border">
              <p class="text-sm font-medium text-foreground">
                {getErrorMessage()}
              </p>
            </div>

            {/* Error Details (Collapsible) */}
            <details class="w-full max-w-lg">
              <summary class="cursor-pointer text-sm text-muted-foreground hover:text-foreground transition-colors">
                View technical details
              </summary>
              <div class="mt-3 p-4 bg-muted/50 rounded-md border text-left">
                <div class="space-y-2 text-sm font-mono">
                  <For each={Object.entries(getErrorDetails())}>
                    {([key, value]) => (
                      <div>
                        <span class="font-semibold text-destructive capitalize">
                          {key}:
                        </span>
                        <p class="text-muted-foreground break-all">
                          {typeof value === "object"
                            ? JSON.stringify(value, null, 2)
                            : String(value)}
                        </p>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </details>

            <Separator class="bg-border/50" />

            {/* Action Buttons */}
            <div class="flex flex-col sm:flex-row gap-3 w-full max-w-md">
              <Button
                onClick={handleGoHome}
                class={cn(
                  "flex-1 gap-2 bg-primary/90 hover:bg-primary text-primary-foreground",
                  "transition-all duration-200 hover:shadow-[0_0_15px_rgba(29,78,216,0.3)]",
                  "active:scale-[0.98] cursor-pointer"
                )}
              >
                <Home class="h-4 w-4" />
                Go Home
              </Button>

              <Button
                onClick={handleReload}
                variant="outline"
                class={cn(
                  "flex-1 gap-2 border-border/60 hover:bg-muted/60",
                  "transition-all duration-200 active:scale-[0.98] cursor-pointer"
                )}
              >
                <AlertTriangle class="h-4 w-4" />
                Retry
              </Button>
            </div>

            <Separator class="bg-border/30" />

            {/* Report Issue Section */}
            <div class="flex flex-col items-center space-y-3">
              <p class="text-sm text-muted-foreground">
                Help us improve Ditto by reporting this routing error
              </p>
              <Button
                onClick={handleReportIssue}
                variant="outline"
                size="sm"
                class={cn(
                  "gap-2 bg-secondary/40 hover:bg-secondary/60 border-secondary/50",
                  "text-secondary-foreground transition-all duration-200",
                  "hover:shadow-[0_0_15px_rgba(148,163,184,0.2)] active:scale-95 cursor-pointer"
                )}
              >
                <Bug class="h-4 w-4" />
                Report Issue
                <ExternalLink class="h-3 w-3 ml-1 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:translate-y-[-0.5px]" />
              </Button>
            </div>

            {/* Footer */}
            <div class="text-xs text-muted-foreground/60 pt-4">
              Error ID: {errorId()}
            </div>
          </div>
        </Card>
      </div>
    )
  }

  return <ErrorBoundary fallback={fallback}>{props.children}</ErrorBoundary>
}

/** @public - Used by App.tsx router */
export default RouterErrorBoundary
