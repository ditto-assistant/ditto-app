import type { Accessor } from "solid-js"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createInbox,
  createSequence,
  decideSends,
  editSend,
  EMAIL_SEQ_BASE,
  EmailSeqInboxListSchema,
  EmailSeqSendListSchema,
  EmailSeqSequenceListSchema,
  enroll,
  type EnrollInput,
  type InboxInput,
  type SequenceInput,
  updateInbox,
  updateSequence,
} from "@/api/emailSequences"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

const KEY = ["email-sequences", 1] as const

/** The approval queue loads this many sends; the screen says when more wait. */
export const PENDING_PAGE = 100

export function useEmailSeqInboxes(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: [...KEY, "inboxes"],
    url: `${EMAIL_SEQ_BASE}/inboxes`,
    schema: EmailSeqInboxListSchema,
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function useEmailSeqSequences(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: [...KEY, "sequences"],
    url: `${EMAIL_SEQ_BASE}/sequences`,
    schema: EmailSeqSequenceListSchema,
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

/** Sends waiting for the person's approval, oldest first, at most PENDING_PAGE. */
export function useEmailSeqPendingSends(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: [...KEY, "sends", "pending_approval"],
    url: `${EMAIL_SEQ_BASE}/sends?status=pending_approval&limit=${PENDING_PAGE}`,
    schema: EmailSeqSendListSchema,
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  })
}

function useEmailSeqMutation<V, R>(
  run: (vars: V) => Promise<R>,
  operation: () => string
) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...KEY] }),
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: operation(),
        where: "email-sequences",
      })
    },
  }))
}

export function useCreateEmailSeqInbox() {
  const t = useT()
  return useEmailSeqMutation(
    (input: InboxInput) => createInbox(input),
    () => t(msg("Couldn't add the inbox"))
  )
}

export function useUpdateEmailSeqInbox() {
  const t = useT()
  return useEmailSeqMutation(
    (vars: { id: string; input: InboxInput }) =>
      updateInbox(vars.id, vars.input),
    () => t(msg("Couldn't update the inbox"))
  )
}

export function useSaveEmailSeqSequence() {
  const t = useT()
  return useEmailSeqMutation(
    (vars: { id?: string; input: SequenceInput }) =>
      vars.id
        ? updateSequence(vars.id, vars.input)
        : createSequence(vars.input),
    () => t(msg("Couldn't save the sequence"))
  )
}

export function useEnrollEmailSeq() {
  const t = useT()
  return useEmailSeqMutation(
    (input: EnrollInput) => enroll(input),
    () => t(msg("Couldn't add the recipients"))
  )
}

export function useDecideEmailSeqSends() {
  const t = useT()
  return useEmailSeqMutation(
    (vars: { decision: "approve" | "reject"; ids: string[] }) =>
      decideSends(vars.decision, vars.ids),
    () => t(msg("Couldn't update the approval queue"))
  )
}

export function useEditEmailSeqSend() {
  const t = useT()
  return useEmailSeqMutation(
    (vars: { id: string; subject: string; body: string }) =>
      editSend(vars.id, vars.subject, vars.body),
    () => t(msg("Couldn't save the email"))
  )
}
