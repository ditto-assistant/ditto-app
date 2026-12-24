import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, Show } from "solid-js"
import { completeMCPServerOAuth } from "@/api/mcpServers"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  closeMCPOAuthPaste,
  mcpOAuthPasteRequest,
} from "@/lib/mcpOAuthLoopback"
import { toast } from "@/lib/toast"

/**
 * The paste step of the MCP OAuth loopback relay (backend
 * docs/mcp-oauth-loopback-relay.md). Some connectors can only sign in through
 * a loopback address, which nothing listens on outside the desktop app. After
 * approving, the browser shows a page that can't load; its address carries
 * the authorization response, and pasting it here lets Ditto finish.
 */
export default function MCPOAuthPasteHost() {
  const t = useT()
  const queryClient = useQueryClient()
  const [address, setAddress] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [failed, setFailed] = createSignal(false)

  const close = () => {
    closeMCPOAuthPaste()
    setAddress("")
    setFailed(false)
  }

  const submit = async (event?: Event) => {
    event?.preventDefault()
    const request = mcpOAuthPasteRequest()
    const pasted = address().trim()
    if (!request || !pasted || submitting()) return
    setSubmitting(true)
    setFailed(false)
    try {
      const result = await completeMCPServerOAuth(pasted, {
        companyId: request.companyId,
      })
      if (result.err || !result.ok) {
        notifyError(result.err ?? new Error("no response"), t, {
          operation: t(msg("Couldn't finish connecting")),
          where: "Connect app › paste address",
        })
        return
      }
      if (!result.ok.success) {
        // The backend's reason stays in the console; the copy is ours.
        console.warn("MCP OAuth paste was not accepted", result.ok.message)
        setFailed(true)
        return
      }
      await queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      toast.success(t(msg("Connected")))
      close()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={mcpOAuthPasteRequest() !== undefined}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent class="max-w-sm sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              <T>Finish connecting</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                After you approve, your browser will show a page that can't
                load. Copy that page's address and paste it here.
              </T>
            </DialogDescription>
          </DialogHeader>
          <div class="py-3">
            <label class="sr-only" for="mcp-oauth-paste-address">
              <T>Page address</T>
            </label>
            <Input
              id="mcp-oauth-paste-address"
              type="url"
              inputmode="url"
              autocomplete="off"
              spellcheck={false}
              placeholder={mcpOAuthPasteRequest()?.redirectURI ?? ""}
              value={address()}
              onInput={(e) => {
                setAddress(e.currentTarget.value)
                if (failed()) setFailed(false)
              }}
              disabled={submitting()}
              aria-invalid={failed() ? "true" : undefined}
              aria-describedby={failed() ? "mcp-oauth-paste-error" : undefined}
            />
            <Show when={failed()}>
              <p
                id="mcp-oauth-paste-error"
                role="alert"
                class="mt-2 text-sm text-destructive"
              >
                <T>
                  That address didn't finish the sign-in. Start connecting again
                  and paste the new address.
                </T>
              </p>
            </Show>
          </div>
          <DialogFooter class="flex-row gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              class="flex-1"
              onClick={close}
              disabled={submitting()}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              class="flex-1"
              disabled={submitting() || !address().trim()}
            >
              <T>Finish</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
