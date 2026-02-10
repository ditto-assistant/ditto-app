import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle, Loader2, Monitor, XCircle } from "lucide-solid"
import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useVerifyDeviceCode } from "@/hooks/useMCPKeys"

type VerifyState = "idle" | "verifying" | "success" | "error"

export default function DeviceAuth() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const verifyMutation = useVerifyDeviceCode()

  const [userCode, setUserCode] = createSignal("")
  const [verifyState, setVerifyState] = createSignal<VerifyState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")

  // Auto-fill from URL params if provided (e.g., /device?code=ABCD-1234)
  createEffect(() => {
    const code = searchParams.code
    if (code && typeof code === "string") {
      setUserCode(code)
    }
  })

  const formatUserCode = (input: string): string => {
    // Remove non-alphanumeric chars except dashes
    const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "")
    // Auto-insert dash after 4 chars
    if (cleaned.length > 4) {
      return cleaned.slice(0, 4) + "-" + cleaned.slice(4, 8)
    }
    return cleaned
  }

  const handleInputChange = (
    e: Event & { currentTarget: HTMLInputElement }
  ) => {
    const formatted = formatUserCode(e.currentTarget.value)
    setUserCode(formatted)
  }

  const handleSubmit = async (e: Event) => {
    e.preventDefault()
    const code = userCode().trim()
    if (code.length < 9) return // XXXX-XXXX = 9 chars

    setVerifyState("verifying")
    setErrorMessage("")

    try {
      await verifyMutation.mutateAsync(code)
      setVerifyState("success")
    } catch (err) {
      setVerifyState("error")
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to verify device code"
      )
    }
  }

  const handleGoHome = () => navigate("/")

  return (
    <div class="flex items-center justify-center min-h-[80vh] px-4">
      <Card class="w-full max-w-md">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <Monitor class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">Authorize Device</CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            Enter the code shown in your MCP client to connect it to Ditto
          </p>
        </CardHeader>
        <CardContent>
          <Switch>
            {/* Success State */}
            <Match when={verifyState() === "success"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">Device Authorized</h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    Your MCP client is now connected to Ditto. You can close
                    this page.
                  </p>
                </div>
                <Button onClick={handleGoHome} class="w-full">
                  Go to Ditto
                </Button>
              </div>
            </Match>

            {/* Error State */}
            <Match when={verifyState() === "error"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">Verification Failed</h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() || "The code may have expired. Please try again."}
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setVerifyState("idle")
                    setUserCode("")
                    setErrorMessage("")
                  }}
                  class="w-full"
                >
                  Try Again
                </Button>
              </div>
            </Match>

            {/* Input State (idle or verifying) */}
            <Match when={verifyState() === "idle" || verifyState() === "verifying"}>
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label
                    for="device-code"
                    class="text-sm font-medium"
                  >
                    Device Code
                  </label>
                  <Input
                    id="device-code"
                    type="text"
                    placeholder="ABCD-1234"
                    value={userCode()}
                    onInput={handleInputChange}
                    maxLength={9}
                    class="text-center text-2xl tracking-[0.3em] font-mono h-14 uppercase"
                    autocomplete="off"
                    autofocus
                    aria-label="Device verification code"
                  />
                  <p class="text-xs text-muted-foreground text-center">
                    This code expires in 10 minutes
                  </p>
                </div>
                <Button
                  type="submit"
                  class="w-full"
                  disabled={
                    userCode().length < 9 || verifyState() === "verifying"
                  }
                >
                  <Show
                    when={verifyState() === "verifying"}
                    fallback="Authorize Device"
                  >
                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                    Verifying...
                  </Show>
                </Button>
              </form>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
