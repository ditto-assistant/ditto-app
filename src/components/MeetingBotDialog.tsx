import { useMutation } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  Suspense,
} from "solid-js"
import { Loader2 } from "lucide-solid"
import {
  createMeetingBot,
  MeetingBotSchema,
  MeetingBotsSchema,
  meetingBotsUrl,
  MeetingCapabilitiesSchema,
  stopMeetingBot,
} from "@/api/meetingBots"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { T } from "@/i18n"

function MeetingBotWorkspace(props: { kg: string; onClose: () => void }) {
  const surfaces = useSurfaceCoordinator()
  const [meetingUrl, setMeetingUrl] = createSignal("")
  const [agentId, setAgentId] = createSignal("")
  const [jiraProject, setJiraProject] = createSignal("DITTO")
  const [createTickets, setCreateTickets] = createSignal(false)
  const [selected, setSelected] = createSignal("")
  const agents = useChatAgents()
  const capabilities = useDittoQuery({
    queryKey: ["meeting-bot-capabilities"],
    url: "/api/v5/meeting-bots/capabilities",
    schema: MeetingCapabilitiesSchema,
    refetchInterval: 10000,
    retry: false,
  })
  const meetings = useDittoQuery({
    queryKey: () => ["meeting-bots", props.kg],
    url: () => meetingBotsUrl(props.kg),
    schema: MeetingBotsSchema,
    refetchInterval: 5000,
    retry: false,
  })
  const detail = useDittoQuery({
    queryKey: () => ["meeting-bot", props.kg, selected()],
    url: () => meetingBotsUrl(props.kg, selected()),
    schema: MeetingBotSchema,
    enabled: () => !!selected(),
    refetchInterval: 3000,
    retry: false,
  })
  const agentItems = createMemo(() => {
    if (!agents.isSuccess) return []
    const active =
      agents.data?.agents.filter((a) => a.status === "active") ?? []
    const choices = active.map((a) => ({ id: a.id, name: a.name }))
    if (props.kg === "" && !active.some((a) => a.kind === "main")) {
      choices.unshift({ id: "main", name: "Main Ditto" })
    }
    return choices
  })
  const meetingItems = createMemo(() =>
    meetings.isSuccess ? (meetings.data?.items ?? []) : []
  )
  const meeting = createMemo(() => (detail.isSuccess ? detail.data : undefined))
  const ready = () => capabilities.isSuccess && capabilities.data?.googleMeet
  const { user } = useAuth()
  const start = useMutation(() => ({
    mutationFn: (body: {
      agentId: string
      meetingUrl: string
      jiraProject: string
      createTickets: boolean
    }) => createMeetingBot(props.kg, body),
    onSuccess: (result) => {
      setSelected(result.id)
      void meetings.refetch()
    },
  }))
  const stop = useMutation(() => ({
    mutationFn: (id: string) => stopMeetingBot(props.kg, id),
    onSuccess: () => {
      void detail.refetch()
      void meetings.refetch()
    },
  }))
  createEffect(() => {
    if (!agentId() && agentItems().length) setAgentId(agentItems()[0].id)
  })
  const active = () =>
    !!meeting() && !["ended", "failed"].includes(meeting()!.status)
  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : "Request failed"
  const time = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`
  return (
    <div class="space-y-4">
      <p class="text-sm text-muted-foreground">
        <T>
          Ditto joins as a named participant and takes notes in a new chat with
          your agent. Admit Ditto from the meeting lobby. Audio is transcribed
          in the cloud while this browser is closed.
        </T>
      </p>
      <form
        class="space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          start.mutate({
            agentId: agentId(),
            meetingUrl: meetingUrl(),
            jiraProject: jiraProject(),
            createTickets: createTickets(),
          })
        }}
      >
        <label class="block space-y-1 text-sm">
          <span>
            <T>Meeting link</T>
          </span>
          <Input
            type="text"
            inputmode="url"
            autocapitalize="none"
            spellcheck={false}
            required
            value={meetingUrl()}
            onInput={(event) => setMeetingUrl(event.currentTarget.value)}
            placeholder="meet.google.com/abc-defg-hij"
          />
        </label>
        <label class="block space-y-1 text-sm">
          <span>
            <T>Ditto agent</T>
          </span>
          <select
            class="h-10 w-full rounded-md border border-input bg-background px-3"
            value={agentId()}
            onChange={(event) => setAgentId(event.currentTarget.value)}
            required
          >
            <option value="">
              <T>Choose an agent</T>
            </option>
            <For each={agentItems()}>
              {(agent) => (
                <option value={agent.id}>{agent.name || agent.id}</option>
              )}
            </For>
          </select>
        </label>
        <label class="block space-y-1 text-sm">
          <span>
            <T>Jira project</T>
          </span>
          <Input
            value={jiraProject()}
            onInput={(event) =>
              setJiraProject(event.currentTarget.value.toUpperCase())
            }
            placeholder="DITTO"
            maxLength={20}
            required={createTickets()}
          />
        </label>
        <label class="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            class="mt-1"
            checked={createTickets()}
            onChange={(event) => setCreateTickets(event.currentTarget.checked)}
          />
          <span>
            <T>
              Let this agent create Jira tickets when someone explicitly asks
              Ditto to create one. Connect Jira to this agent first. Existing
              tool permissions and approvals apply.
            </T>
          </span>
        </label>
        <p class="text-xs text-muted-foreground">
          <T>
            Tell everyone Ditto will take notes. This preview captures mixed
            meeting audio; speaker names are not available yet. Google Meet
            guest access must be enabled. Zoom is coming next.
          </T>
        </p>
        <Show when={!ready()}>
          <p role="status" class="text-sm text-muted-foreground">
            <T>
              The meeting worker is busy or offline. This panel will update when
              it is available.
            </T>
          </p>
        </Show>
        <Show when={capabilities.isError || agents.isError || meetings.isError}>
          <p role="alert" class="text-sm text-destructive">
            <T>
              Could not load meeting setup. Check your connection and reopen
              this panel.
            </T>
          </p>
        </Show>
        <Show when={start.isError}>
          <p role="alert" class="text-sm text-destructive">
            {errorText(start.error)}
          </p>
        </Show>
        <Button
          type="submit"
          disabled={!ready() || !agentId() || !meetingUrl() || start.isPending}
        >
          {start.isPending ? (
            <Loader2 class="mr-2 h-4 w-4 animate-spin" />
          ) : null}
          <T>Send Ditto to meeting</T>
        </Button>
      </form>
      <Show when={meetingItems().length > 0}>
        <label class="block space-y-1 text-sm">
          <span>
            <T>Recent meetings</T>
          </span>
          <select
            class="h-10 w-full rounded-md border border-input bg-background px-3"
            value={selected()}
            onChange={(event) => setSelected(event.currentTarget.value)}
          >
            <option value="">
              <T>Choose a meeting</T>
            </option>
            <For each={meetingItems()}>
              {(item) => (
                <option value={item.id}>
                  {item.botName} · {item.status} ·{" "}
                  {new Date(item.createdAt).toLocaleString()}
                </option>
              )}
            </For>
          </select>
        </label>
      </Show>
      <Show when={detail.isError && selected()}>
        <p role="alert" class="text-sm text-destructive">
          {errorText(detail.error)}
        </p>
      </Show>
      <Show when={meeting()}>
        {(item) => (
          <section
            class="space-y-3 rounded-lg border p-3"
            aria-label="Meeting bot status"
          >
            <div class="flex items-center justify-between gap-3">
              <p role="status" class="text-sm font-medium">
                {item().botName} · {item().status}
              </p>
              <Show when={active()}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={stop.isPending || item().status === "stopping"}
                  onClick={() => stop.mutate(item().id)}
                >
                  <T>Stop Ditto</T>
                </Button>
              </Show>
            </div>
            <Show when={item().status === "waiting"}>
              <p class="text-sm">
                <T>Admit the named Ditto participant in Google Meet.</T>
              </p>
            </Show>
            <Show when={item().error}>
              <p role="alert" class="text-sm text-destructive">
                {item().error}
              </p>
            </Show>
            <Show when={stop.isError}>
              <p role="alert" class="text-sm text-destructive">
                {errorText(stop.error)}
              </p>
            </Show>
            <Button
              variant="link"
              class="h-auto p-0 text-sm"
              onClick={() => {
                surfaces.openThread(item().threadId)
                props.onClose()
              }}
            >
              <T>Open agent notes and Jira results</T>
            </Button>
            <div
              class="max-h-48 space-y-2 overflow-y-auto text-sm"
              role="log"
              aria-label="Meeting transcript"
            >
              <Show
                when={item().segments.length}
                fallback={
                  <p class="text-muted-foreground">
                    <T>
                      Finalized speech appears here after transcription, usually
                      within 15–30 seconds.
                    </T>
                  </p>
                }
              >
                <For each={item().segments}>
                  {(segment) => (
                    <p>
                      <span class="text-xs text-muted-foreground">
                        {time(segment.startSeconds)} · {segment.speaker}
                      </span>
                      <br />
                      {segment.text}
                    </p>
                  )}
                </For>
              </Show>
            </div>
          </section>
        )}
      </Show>
      <Show when={!user()}>
        <p role="alert">
          <T>Sign in to manage meeting bots.</T>
        </p>
      </Show>
    </div>
  )
}

export default function MeetingBotDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  kg: string
}) {
  const { user } = useAuth()
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            <T>Send Ditto to a meeting</T>
          </DialogTitle>
          <DialogDescription>
            <T>Google Meet cloud preview</T>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={props.open && user()?.uid ? `${user()?.uid}\0${props.kg}` : ""}
          keyed
        >
          <Suspense
            fallback={
              <p>
                <T>Loading meeting setup…</T>
              </p>
            }
          >
            <MeetingBotWorkspace
              kg={props.kg}
              onClose={() => props.onOpenChange(false)}
            />
          </Suspense>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
