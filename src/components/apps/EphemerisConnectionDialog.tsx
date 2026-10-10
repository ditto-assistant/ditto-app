import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/solid-query"
import { ChartNoAxesColumnIncreasing } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  Show,
} from "solid-js"
import {
  createMCPServer,
  deleteMCPServer,
  updateMCPServer,
  validateEphemerisConnection,
  validateEphemerisKey,
} from "@/api/mcpServers"
import { SettingsAppDialog } from "@/components/modals/Settings/SettingsAppShell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useEphemerisValidation } from "@/hooks/useEphemerisValidation"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import { useRefreshConnections } from "@/hooks/useWorkflowTemplates"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  EPHEMERIS_NAME,
  ephemerisRequest,
  isEphemerisServer,
} from "./ephemeris"

export const EphemerisConnectionDialog: Component<{
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const client = useQueryClient()
  const query = useMCPServersList(() => props.open)
  const data = useRetainedQueryData(query)
  const server = () => data()?.servers.find(isEphemerisServer)
  const access = useEphemerisValidation(server)
  const refresh = useRefreshConnections()
  const [key, setKey] = createSignal("")
  const [validated, setValidated] = createSignal(false)
  let generation = 0
  onCleanup(() => generation++)
  const mutations = useIsMutating(() => ({
    mutationKey: ["ephemerisConnection"],
  }))
  const pending = () => mutations() > 0
  createEffect(
    on(
      () => [props.open, user()?.uid],
      () => {
        generation++
        setKey("")
        setValidated(false)
      }
    )
  )

  const change = useMutation(() => ({
    mutationKey: ["ephemerisConnection", user()?.uid],
    mutationFn: async (operation: "save" | "validate" | "disconnect") => {
      const started = generation
      const uid = user()?.uid
      if (!uid) throw new Error("Sign in to connect Ephemeris")
      const existing = server()
      if (operation === "disconnect") {
        if (existing) {
          const result = await deleteMCPServer(existing.id)
          if (result.err) throw result.err
        }
        return false
      }
      const id = existing?.id
      if (operation === "save") {
        const candidate = key().trim()
        const check = await validateEphemerisKey(candidate)
        if (check.err || !check.ok)
          throw check.err ?? new Error("Validation failed")
        if (user()?.uid !== uid || started !== generation || !props.open)
          return false
        const request = ephemerisRequest(candidate)
        const result = existing
          ? await updateMCPServer(existing.id, request)
          : await createMCPServer(request)
        if (result.err || !result.ok)
          throw result.err ?? new Error("Connection could not be saved")
        // Never leave an entered key in the form after saving it.
        if (user()?.uid === uid && started === generation) setKey("")
        await client.invalidateQueries({ queryKey: ["mcpServers"] })
        return user()?.uid === uid
      }
      if (!id) throw new Error("Save an API key first")
      const validation = await validateEphemerisConnection(id)
      if (validation.err || !validation.ok)
        throw validation.err ?? new Error("Validation failed")
      return user()?.uid === uid
    },
    onSuccess: async (valid) => {
      setValidated(valid)
      await client.invalidateQueries({ queryKey: ["mcpServers"] })
      await client.invalidateQueries({ queryKey: ["ephemerisValidation"] })
      await refresh()
    },
    onError: (error) => {
      setValidated(false)
      notifyError(error, t, {
        operation: t(msg("Couldn't update the Ephemeris connection")),
        where: "Apps & services › Cascade Ephemeris",
      })
    },
  }))

  const available = () => query.isFetched && !query.isError
  return (
    <SettingsAppDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) {
          generation++
          setKey("")
        }
        props.onOpenChange(open)
      }}
      icon={<ChartNoAxesColumnIncreasing size={22} />}
      name={EPHEMERIS_NAME}
      status={
        access.isFetching
          ? "pending"
          : (validated() || access.isSuccess) &&
              !change.isError &&
              !access.isError
            ? "connected"
            : server()
              ? "attention"
              : "available"
      }
      description={<T>Forecast your time series with probabilistic models.</T>}
    >
      <div class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <T>
            Forecasts send your selected data to Cascade and spend credits from
            your Ephemeris account. Ditto encrypts your saved key. Validation
            checks your balance without making a forecast.
          </T>
        </p>
        <div class="flex flex-wrap gap-4 text-sm">
          <a
            class="underline"
            href="https://ephemeris.cascade.industries/dashboard/api-keys"
            target="_blank"
            rel="noopener noreferrer"
          >
            <T>API keys and revocation</T>
          </a>
          <a
            class="underline"
            href="https://ephemeris.cascade.industries/docs"
            target="_blank"
            rel="noopener noreferrer"
          >
            <T>Pricing, limits and data handling</T>
          </a>
        </div>
        <Show when={query.isError}>
          <p role="alert">
            <T>Couldn't load your saved connection.</T>
          </p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            <T>Try again</T>
          </Button>
        </Show>
        <form
          class="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (key().trim() && available() && !pending()) change.mutate("save")
          }}
        >
          <label for="ephemeris-api-key" class="block text-sm font-medium">
            {server() ? <T>Replacement API key</T> : <T>Ephemeris API key</T>}
          </label>
          <Input
            id="ephemeris-api-key"
            type="password"
            autocomplete="off"
            spellcheck={false}
            value={key()}
            onInput={(e) => setKey(e.currentTarget.value)}
            placeholder="pc_live_…"
            required
            disabled={pending()}
          />
          <Button
            type="submit"
            class="min-h-11"
            disabled={!available() || !key().trim() || pending()}
          >
            <T>Save and validate</T>
          </Button>
        </form>
        <Show when={server()}>
          <p class="text-sm" role="status">
            {(validated() || access.isSuccess) &&
            !change.isError &&
            !access.isError ? (
              <T>API key validated. Forecasting tools are available.</T>
            ) : (
              <T>
                A key is saved. Validate it to check access, or enter a
                replacement key.
              </T>
            )}
          </p>
          <div class="flex flex-wrap gap-2">
            <Button
              variant="outline"
              class="min-h-11"
              disabled={pending() || !server()?.enabled}
              onClick={() => change.mutate("validate")}
            >
              <T>Validate saved key</T>
            </Button>
            <Button
              variant="destructive"
              class="min-h-11"
              disabled={pending()}
              onClick={() => change.mutate("disconnect")}
            >
              <T>Disconnect Ephemeris</T>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <T>
              Disconnect removes the key from Ditto. Revoke it in the Ephemeris
              dashboard to prevent use by other clients.
            </T>
          </p>
        </Show>
      </div>
    </SettingsAppDialog>
  )
}
