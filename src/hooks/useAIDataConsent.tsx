import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  batch,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import {
  acceptAIDataConsent,
  AI_DATA_CONSENT_VERSION,
  AIDataConsentStatus,
  aiDataConsentStatusFromAcknowledgements,
  AIDataConsentSurface,
  hasAcceptedCurrentAIDataConsent,
} from "@/api/aiDataConsent"
import { UserAcknowledgementsResponseSchema } from "@/api/modelCuration"
import AIDataConsentDialog from "@/components/AIDataConsentDialog"
import { useAuth } from "@/hooks/useAuth"
import { createQueryProjection } from "@/lib/createQueryProjection"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const AI_DATA_CONSENT_QUERY_KEY = "aiDataConsent"

const EMPTY_AI_DATA_CONSENT_STATUS: AIDataConsentStatus = {
  accepted: false,
  version: null,
  acceptedAt: null,
}

interface ConsentRequest {
  surface: AIDataConsentSurface
  passive: boolean
}

interface AIDataConsentContextValue {
  status: Accessor<AIDataConsentStatus>
  isLoading: Accessor<boolean>
  isAccepting: Accessor<boolean>
  isPromptOpen: Accessor<boolean>
  hasAccepted: Accessor<boolean>
  acceptAIDataConsent: (
    surface: AIDataConsentSurface,
    options?: { passive?: boolean }
  ) => Promise<AIDataConsentStatus>
  ensureAIDataConsent: (
    surface: AIDataConsentSurface,
    options?: { passive?: boolean }
  ) => Promise<boolean>
}

const AIDataConsentContext = createContext<
  AIDataConsentContextValue | undefined
>(undefined)

export function AIDataConsentProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const statusQuery = useDittoQuery({
    queryKey: [AI_DATA_CONSENT_QUERY_KEY, AI_DATA_CONSENT_VERSION],
    url: "/api/v5/user-acknowledgements",
    schema: UserAcknowledgementsResponseSchema,
    transform: (response) =>
      aiDataConsentStatusFromAcknowledgements(response.acknowledgements),
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  })

  const [request, setRequest] = createSignal<ConsentRequest | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  let passiveCheckUid: string | undefined
  let activePromise: Promise<boolean> | null = null
  let resolveActive: ((accepted: boolean) => void) | null = null

  // Consent is read by the always-mounted shell's dialog gates. A cached
  // resource read there registers the shell's Suspense boundary, so a startup
  // refresh can detach the focused composer when the response arrives.
  const status = createQueryProjection(() =>
    statusQuery.isLoading || statusQuery.isPending
      ? EMPTY_AI_DATA_CONSENT_STATUS
      : (statusQuery.data ?? EMPTY_AI_DATA_CONSENT_STATUS)
  )
  const hasAccepted = () => hasAcceptedCurrentAIDataConsent(status())
  const isLoading = () => statusQuery.isLoading || statusQuery.isPending
  const isAccepting = () => acceptMutation.isPending
  const isPromptOpen = () => request() !== null

  const acceptMutation = useMutation<
    AIDataConsentStatus,
    Error,
    ConsentRequest
  >(() => ({
    mutationFn: (currentRequest) =>
      acceptAIDataConsent({
        version: AI_DATA_CONSENT_VERSION,
        metadata: {
          surface: currentRequest.surface,
          passive: currentRequest.passive,
          copyVersion: AI_DATA_CONSENT_VERSION,
          // This marketplace consent exists to satisfy app-store privacy
          // review requirements (Apple App Review and comparable Google Play
          // disclosure expectations). It is separate from per-model data
          // retention acknowledgements, which warn about provider storage or
          // training policy after the user has already allowed AI processing.
          requirement: "app_store_ai_data_sharing_consent",
        },
      }),
    onSuccess: (data) => {
      const userId = user()?.uid
      // useDittoQuery appends the authenticated user id to the configured key.
      queryClient.setQueryData(
        [AI_DATA_CONSENT_QUERY_KEY, AI_DATA_CONSENT_VERSION, userId],
        data
      )
      queryClient.invalidateQueries({
        queryKey: [AI_DATA_CONSENT_QUERY_KEY, AI_DATA_CONSENT_VERSION],
      })
    },
  }))

  const acceptAIDataConsentForSurface: AIDataConsentContextValue["acceptAIDataConsent"] =
    (surface, options = {}) => {
      setError(null)
      return acceptMutation.mutateAsync({
        surface,
        passive: options.passive === true,
      })
    }

  const closeRequest = (accepted: boolean) => {
    batch(() => {
      setRequest(null)
      setError(null)
    })
    resolveActive?.(accepted)
    activePromise = null
    resolveActive = null
  }

  const ensureAIDataConsent: AIDataConsentContextValue["ensureAIDataConsent"] =
    async (surface, options = {}) => {
      if (hasAccepted()) return true
      const requestUid = user()?.uid
      if (!requestUid) return false
      const passive = options.passive === true
      // HomeScreen reacts to loading transitions. Spend the passive attempt
      // before refetching so a failed lookup cannot start a refresh loop.
      if (passive && passiveCheckUid === requestUid) return false
      if (passive) passiveCheckUid = requestUid

      const refreshed = await statusQuery.refetch().catch(() => null)
      // A failed lookup means unknown, not declined. Keep feature dispatch
      // blocked and retry on the next attempt without asking for consent again.
      if (user()?.uid !== requestUid || !refreshed?.isSuccess) return false
      if (hasAcceptedCurrentAIDataConsent(refreshed.data)) return true

      if (activePromise) return activePromise

      setError(null)
      setRequest({ surface, passive })
      activePromise = new Promise<boolean>((resolve) => {
        resolveActive = resolve
      })
      return activePromise
    }

  const handleAccept = async () => {
    const currentRequest = request()
    if (!currentRequest) return
    setError(null)
    try {
      await acceptAIDataConsentForSurface(currentRequest.surface, {
        passive: currentRequest.passive,
      })
      closeRequest(true)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save consent. Please try again."
      )
    }
  }

  const value: AIDataConsentContextValue = {
    status,
    isLoading,
    isAccepting,
    isPromptOpen,
    hasAccepted,
    acceptAIDataConsent: acceptAIDataConsentForSurface,
    ensureAIDataConsent,
  }

  return (
    <AIDataConsentContext.Provider value={value}>
      {props.children}
      <AIDataConsentDialog
        open={request() !== null}
        surface={request()?.surface ?? "chat_send"}
        isAccepting={acceptMutation.isPending}
        error={error()}
        acceptLabel={
          request()?.surface === "post_tos" ? "Agree and continue" : undefined
        }
        onAccept={handleAccept}
        onCancel={() => closeRequest(false)}
      />
    </AIDataConsentContext.Provider>
  )
}

export function useAIDataConsent() {
  const context = useContext(AIDataConsentContext)
  if (!context) {
    throw new Error(
      "useAIDataConsent must be used within AIDataConsentProvider"
    )
  }
  return context
}
