import type { User as FirebaseUser } from "firebase/auth"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, onCleanup } from "solid-js"
import type { RemoteControlDeliveryMode, User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { optimisticMutate } from "@/lib/optimisticMutate"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"

type PreferenceChange = {
  mode: RemoteControlDeliveryMode
  actor: FirebaseUser
}

/**
 * The delivery a Remote Control composer uses by default (DITTO-2443).
 *
 * Account-backed. Anything other than an explicit, loaded "steer" — a missing
 * stored choice, an unresolved or placeholder profile, a backend that predates
 * the field — reads as "queue", the behavior every account had before this
 * preference existed. The preference never grants Send now: the composer still
 * requires the session's own steering capability and falls back to the normal
 * send where it is unavailable. Cache reads avoid registering shell Suspense.
 */
export function useRemoteControlDeliveryPreference() {
  const { user: authUser } = useAuth()
  const profile = useUser()
  const client = useQueryClient()
  const t = useT()
  const [revision, setRevision] = createSignal(0, { ownedWrite: true })

  onCleanup(
    client.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      if (
        (event.type === "updated" ||
          event.type === "added" ||
          event.type === "removed") &&
        key[0] === "user" &&
        key[1] === authUser()?.uid
      ) {
        setRevision((value) => value + 1)
      }
    })
  )

  const currentProfile = createMemo(() => {
    void revision()
    const uid = authUser()?.uid
    if (!uid || profile.status !== "success" || profile.isPlaceholderData)
      return undefined
    return client.getQueryData<User>(userQueryKey(uid))
  })
  const ready = () => currentProfile() !== undefined
  const mode = (): RemoteControlDeliveryMode =>
    ready() &&
    currentProfile()?.preferences.remoteControlDeliveryMode === "steer"
      ? "steer"
      : "queue"

  const mutation = useMutation<User, Error, PreferenceChange>(() => ({
    scope: { id: "remote-control-delivery-preference" },
    mutationFn: ({ mode, actor }) =>
      updateUserPreferences(
        { remoteControlDeliveryMode: mode },
        undefined,
        actor
      ),
  }))

  // Held from before the first await until the save settles, so two quick
  // choices cannot interleave their optimistic snapshots and rollbacks. The
  // plain flag guards synchronously (signal writes are batched until flush);
  // the signal lets tracked readers of isPending() see both transitions.
  let saving = false
  const [savingSignal, setSavingSignal] = createSignal(false, {
    ownedWrite: true,
  })
  const setSaving = (value: boolean) => {
    saving = value
    setSavingSignal(value)
  }
  return {
    ready,
    mode,
    isPending: () => savingSignal() || mutation.isPending,
    setMode: async (next: RemoteControlDeliveryMode): Promise<void> => {
      const actor = authUser()
      if (!actor || !ready() || saving || mutation.isPending) return
      setSaving(true)
      const key = userQueryKey(actor.uid)
      const write = (value: RemoteControlDeliveryMode | undefined) => {
        if (authUser()?.uid !== actor.uid) return
        client.setQueryData<User>(key, (current) =>
          current
            ? {
                ...current,
                preferences: {
                  ...current.preferences,
                  remoteControlDeliveryMode: value,
                },
              }
            : current
        )
      }
      try {
        // Await cancellation first: an in-flight profile refetch reverts to
        // its pre-fetch snapshot when cancelled, which would otherwise land
        // after the optimistic write and erase it.
        await client.cancelQueries({ queryKey: key })
        const previous =
          client.getQueryData<User>(key)?.preferences.remoteControlDeliveryMode
        const updated = await optimisticMutate(
          () => {
            write(next)
            return () => write(previous)
          },
          () => mutation.mutate({ mode: next, actor })
        )
        // An older backend drops the unknown field; keep what it answered so
        // the control never claims a default the account does not have.
        write(updated.preferences.remoteControlDeliveryMode)
      } catch (error) {
        if (authUser()?.uid === actor.uid)
          toast.error(
            t(msg("Couldn't save your Remote Control default. Try again."))
          )
        throw error
      } finally {
        setSaving(false)
      }
    },
  }
}
