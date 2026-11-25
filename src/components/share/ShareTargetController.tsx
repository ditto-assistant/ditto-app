import { Capacitor } from "@capacitor/core"
import { createEffect, createMemo, createSignal, onSettled } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { newThreadDraftAgentID } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"
import {
  dismissIncomingShare,
  enqueueIncomingShare,
  handOffSharedAttachments,
  hasShareContent,
  type IncomingShare,
  incomingShares,
  incomingShareText,
} from "@/lib/shareTarget/incomingShare"
import {
  nativeShareTargetAvailable,
  onNativeShareReceived,
  publishShareContacts,
  type ShareContact,
  takeNativeShares,
} from "@/lib/shareTarget/nativeShareTarget"
import {
  resolveShareTarget,
  shareContactsFor,
  shareContactsSignature,
  type ShareTarget,
  shareTargetsFor,
} from "@/lib/shareTarget/shareTargets"
import { takeWebShareLaunch } from "@/lib/shareTarget/webShareTarget"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import ShareToAgentDialog from "./ShareToAgentDialog"

const CONTACTS_KEY = "ditto.shareContacts.v1:"

/**
 * Receives what other apps share into Ditto from the OS share sheet
 * (DITTO-3110) and puts it in front of the agent the person picks.
 *
 * Sources: the Android intent and the iOS Share extension (both through the
 * DittoShareTarget plugin) and the installed web app's Web Share Target. A
 * share waits until someone is signed in. If it was sent to an agent contact
 * in the share sheet it goes straight to that agent's chat; otherwise the
 * person picks one. Nothing is sent: the text lands in the draft and the files
 * as attachments, for the person to review and send.
 *
 * On iOS and Android it also publishes the person's agents as share-sheet
 * contacts, so the next share can go to an agent in one tap.
 */
export default function ShareTargetController() {
  const t = useT()
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()
  const signedIn = () => !!user()?.uid

  // A share whose files could not be read, with no text either, has nothing
  // to put in front of an agent; say so instead of doing nothing.
  const receive = (share: IncomingShare) => {
    if (hasShareContent(share)) enqueueIncomingShare(share)
    else
      toast.error(
        t(msg("Couldn't receive what you shared. Try sharing it again."))
      )
  }

  onSettled(() => {
    let disposed = false
    let removeListener: (() => Promise<void>) | undefined
    let taking: Promise<void> | null = null

    const takeNative = () => {
      // One take at a time; a share arriving during it triggers another.
      const next = (taking ?? Promise.resolve()).then(async () => {
        const shares = await takeNativeShares()
        if (disposed) return
        for (const share of shares) receive(share)
      })
      taking = next.catch(() => {
        console.warn("Unable to read content shared to Ditto")
      })
    }

    if (nativeShareTargetAvailable()) {
      const listener = onNativeShareReceived(takeNative)
      void listener?.then((handle) => {
        if (disposed) void handle.remove()
        else removeListener = () => handle.remove()
      })
      takeNative()
    }

    void takeWebShareLaunch()
      .then((share) => {
        if (disposed) return
        if (share === "failed") {
          toast.error(
            t(msg("Couldn't receive what you shared. Try sharing it again."))
          )
        } else if (share) {
          receive(share)
        }
      })
      .catch(() => {
        toast.error(
          t(msg("Couldn't receive what you shared. Try sharing it again."))
        )
      })

    return () => {
      disposed = true
      void removeListener?.()
    }
  })

  // Fetched only once someone is signed in; shares and contacts both need it.
  const directory = useChatAgents()
  const agents = () =>
    signedIn() ? (untrackedQueryData(directory)?.agents ?? []) : []
  const agentsSettled = () =>
    signedIn() && (directory.isSuccess || directory.isError)
  const targets = createMemo(() =>
    shareTargetsFor({
      kgID: kgID(),
      agents: agents(),
      main: resolveMainAgentIdentity(kgID(), agents(), threads.sessions()),
      mainLabel: t(msg("Main Agent")),
      untitledLabel: t(msg("Untitled agent")),
    })
  )

  const current = () => (signedIn() ? incomingShares()[0] : undefined)
  // A share sent to an agent contact skips the picker, but only once the
  // agents are known: until then it might be any of them.
  const directTarget = () => {
    const share = current()
    if (!share?.targetAgentId || !agentsSettled()) return undefined
    return resolveShareTarget(targets(), share.targetAgentId)
  }
  const [delivering, setDelivering] = createSignal(false)

  const activeDraftThreadId = () =>
    threads.activeThreadId() ?? newThreadDraftAgentID() ?? MAIN_SESSION_ID

  const deliver = (share: IncomingShare, target: ShareTarget) => {
    const uid = user()?.uid
    if (!uid || delivering()) return
    setDelivering(true)
    triggerHaptic(HapticPattern.Light)
    const open = () => {
      const text = incomingShareText(share)
      if (text) {
        // An open chat has already hydrated its draft, so a queued prefill
        // would wait for the next visit: add the text to it directly.
        if (activeDraftThreadId() === target.draftThreadId) {
          compose.appendToMessage(text)
        } else {
          queueComposerPrefill(uid, target.draftThreadId, text, {
            onBlocked: "append",
          })
        }
      }
      handOffSharedAttachments(uid, target.draftThreadId, share.files)
      if (target.main) surfaces.openMainAgent()
      else surfaces.openThread(target.draftThreadId)
      track("conversation", {
        action:
          share.targetAgentId === target.agentId
            ? "share_to_agent_contact"
            : "share_to_agent",
        context: share.source,
        count: share.files.length,
      })
      dismissIncomingShare(share.id)
      setDelivering(false)
      toast.success(
        t(msg("Added to {{agent}}'s chat. Review it, then send."), {
          agent: target.name,
        })
      )
      if (share.skippedFiles > 0) {
        toast.error(
          t(msg("{{count}} shared file(s) couldn't be added."), {
            count: share.skippedFiles,
          })
        )
      }
      requestAnimationFrame(() => compose.focusMainInput())
    }
    if (deferSurfaceLeave(open)) return
    open()
  }

  createEffect(
    () => [current(), directTarget()] as const,
    ([share, target]) => {
      if (share && target) deliver(share, target)
    }
  )

  const pickerOpen = () => {
    const share = current()
    if (!share || !agentsSettled() || delivering()) return false
    return !directTarget()
  }

  // Share-sheet contacts. Republished only when the list changes, and cleared
  // when the person signs out so the next person's share sheet is not theirs.
  createEffect(
    () => {
      if (!nativeShareTargetAvailable()) return null
      const uid = user()?.uid ?? ""
      if (!uid) return { uid, contacts: [] as ShareContact[] }
      if (!directory.isSuccess) return null
      return { uid, contacts: shareContactsFor(targets(), agents()) }
    },
    (next) => {
      if (!next) return
      const storageKey = `${CONTACTS_KEY}${Capacitor.getPlatform()}`
      const signature = `${next.uid}\u0002${shareContactsSignature(next.contacts)}`
      try {
        if (localStorage.getItem(storageKey) === signature) return
      } catch {
        // Publish anyway.
      }
      void publishShareContacts(next.contacts)
        .then(() => {
          try {
            localStorage.setItem(storageKey, signature)
          } catch {
            // Republished next launch instead.
          }
        })
        .catch(() => console.warn("Unable to publish share contacts"))
    }
  )

  return (
    <ShareToAgentDialog
      open={pickerOpen()}
      share={current()}
      targets={targets()}
      agents={agents()}
      onPick={(target) => {
        const share = current()
        if (share) deliver(share, target)
      }}
      onCancel={() => {
        const share = current()
        if (share) dismissIncomingShare(share.id)
      }}
    />
  )
}
