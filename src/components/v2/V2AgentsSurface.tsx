import { lazy, Suspense } from "solid-js"
import { T } from "@/i18n"

const AgentIntegrations = lazy(
  () => import("@/components/modals/Settings/AgentIntegrationsTabContent")
)

/**
 * Agent management now belongs beside each Ditto in Chats. This route remains
 * the home for external agent integrations and for existing /ai/agents links.
 */
export default function V2AgentsSurface() {
  return (
    <Suspense
      fallback={
        <div class="v2-settings-status" role="status">
          <T>Loading integrations…</T>
        </div>
      }
    >
      <AgentIntegrations />
    </Suspense>
  )
}
