import PixelAvatar from "@/components/shell/PixelAvatar"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import { clearCrew, pendingCrew } from "@/lib/crewPlan"
import { requestLivePrompt } from "@/lib/livePromptEvents"
import { Button } from "@/components/ui/button"
import { useChatHeldForConsent } from "./conversationalOnboardingState"

// An accepted composer request can outlive a remount. The composer settles
// these as started even if the UI leaves before the final receipt arrives.
const [inFlight, setInFlight] = createSignal(new Set<string>())
// The named agents are a plan until the user requests setup in personal Main.
// Reuse the suggested-reply path so composer safeguards and drafts survive.
export default function CrewSetup(props: { uid: string }) {
  const auth = useAuth()
  const graph = useActiveGraphKgID()
  const held = useChatHeldForConsent()
  const ai = useAIDataConsent()
  const plan = () => pendingCrew(props.uid)
  const members = () => {
    const current = plan()
    return current && "members" in current ? current.members : undefined
  }
  const ready = () =>
    auth.user()?.uid === props.uid &&
    graph() === "" &&
    !held() &&
    !ai.isLoading() &&
    ai.hasAccepted()
  const busy = () => inFlight().has(props.uid)
  const [failed, setFailed] = createSignal(false)
  let sending: AbortController | undefined
  onCleanup(() => sending?.abort())
  async function send() {
    const selection = plan()
    if (!ready() || !selection || sending || busy()) return
    const uid = props.uid
    let taken = false
    sending = new AbortController()
    setInFlight((current) => new Set(current).add(uid))
    setFailed(false)
    try {
      const receipt = await requestLivePrompt(
        { source: "suggestion", text: selection.request },
        {
          signal: sending.signal,
          onTaken: () => {
            taken = true
          },
        }
      )
      // Claiming the composer precedes its account guard. A definitive
      // refusal means nothing was sent, even after control.accept().
      if (receipt.status === "blocked") taken = false
      else taken ||= ["started", "queued", "completed"].includes(receipt.status)
    } catch {
      // Only a request never taken by the composer is safe to retry.
    } finally {
      if (taken && pendingCrew(uid)?.intent === selection.intent) clearCrew(uid)
      sending = undefined
      setInFlight((current) => {
        const next = new Set(current)
        next.delete(uid)
        return next
      })
    }
    if (!taken) setFailed(true)
  }
  return (
    <Show when={ready() && plan()}>
      <div
        class="mx-auto my-3 w-full max-w-md rounded-2xl border border-border bg-card p-4 text-left text-foreground"
        data-testid="crew-setup"
      >
        <p class="text-sm text-muted-foreground">
          <T>Your team plan is ready</T>
        </p>
        <Show when={members()}>
          <div class="grid grid-cols-2 gap-2 my-2">
            <For each={members()}>
              {(member) => (
                <div class="flex items-center gap-1">
                  <PixelAvatar
                    id={"crew-" + member.name}
                    size={40}
                    name={member.name}
                    pixelLook={member.look}
                    hideProp
                  />
                  <span class="text-xs break-words min-w-0">{member.name}</span>
                </div>
              )}
            </For>
          </div>
        </Show>
        <h2 class="mt-1 text-lg font-semibold">{plan()?.team}</h2>
        <p class="my-3 text-sm">{plan()?.request}</p>
        <div class="flex flex-wrap gap-2">
          <Button type="button" disabled={busy()} onClick={() => void send()}>
            <T>Ask Ditto to set up my team</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy()}
            onClick={() => clearCrew(props.uid)}
          >
            <T>Not now</T>
          </Button>
        </div>
        <Show when={failed()}>
          <p role="alert">
            <T>Check your chat. If the request is missing, try again.</T>
          </p>
        </Show>
      </div>
    </Show>
  )
}
