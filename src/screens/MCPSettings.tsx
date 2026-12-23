import { useNavigate } from "@solidjs/router"
import { ArrowLeft } from "lucide-solid"
import { Component, createEffect } from "solid-js"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import { Button } from "@/components/ui/button"
import { DITTO_APP_ICON } from "@/constants"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"

/**
 * Generic MCP onboarding page — same content as Settings → Use Ditto in
 * other apps, but as a standalone, deep-linkable page (no app shell). Use this when you
 * need the full setup instructions for every MCP client (Claude, Grok,
 * Cursor, Codex, Antigravity, etc.).
 */
const MCPSettings: Component<{ autoOpenCreate?: boolean }> = (props) => {
  const auth = useAuth()
  const navigate = useNavigate()

  createEffect(
    () => ({
      loading: auth.isLoading(),
      allowed: canAccessAuthenticatedRoutes(auth.user()),
      autoOpen: props.autoOpenCreate,
    }),
    ({ loading, allowed, autoOpen }) => {
      if (loading) return
      if (!allowed) {
        const path = autoOpen ? "/mcp/newkey" : "/mcp"
        navigate(`/login?next=${encodeURIComponent(path)}`, { replace: true })
      }
    }
  )

  let hasTracked = false
  createEffect(
    () => ({
      loading: auth.isLoading(),
      allowed: canAccessAuthenticatedRoutes(auth.user()),
      autoOpen: props.autoOpenCreate,
    }),
    ({ loading, allowed, autoOpen }) => {
      if (hasTracked || loading) return
      if (!allowed) return
      hasTracked = true
      track("mcp_landing", {
        action: "view",
        auto_open: autoOpen ? "true" : "false",
      })
    }
  )

  const handleBackToDitto = () => {
    track("mcp_landing", {
      action: "navigate",
      context: "back_to_ditto",
    })
    window.location.assign("/")
  }

  // `flex-1 overflow-y-auto` because global.css locks html/body/#root with
  // overflow:hidden — the chat app relies on internal scrollers, so this
  // standalone page has to be its own scroll container.
  return (
    <main class="flex-1 overflow-y-auto flex justify-center px-4 py-8 sm:py-12 bg-background">
      <Button
        variant="ghost"
        size="sm"
        class="fixed left-3 top-3 z-10 bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground sm:left-4 sm:top-4"
        onClick={handleBackToDitto}
      >
        <ArrowLeft class="h-4 w-4" />
        <T>Back to Ditto</T>
      </Button>
      <div class="w-full max-w-2xl space-y-6">
        <header class="flex flex-col items-center text-center space-y-3">
          <img src={DITTO_APP_ICON} alt="Ditto" class="h-14 w-14 rounded-xl" />
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight">Ditto MCP</h1>
            <p class="text-sm text-muted-foreground">
              <T>
                Connect Claude, Grok, Cursor, Codex, OpenCode, and other MCP
                clients to your Ditto memories.
              </T>
            </p>
          </div>
        </header>
        <MCPKeysTabContent autoOpenCreate={props.autoOpenCreate} />
      </div>
    </main>
  )
}

export default MCPSettings
