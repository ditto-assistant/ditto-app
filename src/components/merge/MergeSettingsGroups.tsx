import { createMemo, createSignal, Match, onCleanup, Switch } from "solid-js"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { useAccountMergeRequests } from "@/hooks/useAccountMerge"
import { T } from "@/i18n"
import { mergeLocks } from "@/lib/accountMerge"
import { queryData } from "@/lib/queryData"
import AccountMergeRequests from "./AccountMergeRequests"
import AccountMergeWizard from "./AccountMergeWizard"
import SpaceMergeDialog, { useMergeableSpaces } from "./SpaceMergeDialog"

/**
 * The merge half of Settings › Account › Merge or delete account
 * (DITTO-2669, DITTO-2670): open requests, merging accounts, merging Spaces.
 * Both merges delete what they merge away, so they sit with Delete account.
 */
function MergeSettingsGroups() {
  const [wizardOpen, setWizardOpen] = createSignal(false)
  const [spacesOpen, setSpacesOpen] = createSignal(false)
  const spaces = useMergeableSpaces()
  // Shares the request list's cache with the requests group above.
  const requestsQuery = useAccountMergeRequests()
  // A pending request stops locking when it expires, with or without a
  // refetch, so the clock is read too.
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(tick))
  const locks = createMemo(() =>
    mergeLocks(queryData(requestsQuery)?.requests ?? [], now())
  )
  return (
    <>
      <AccountMergeRequests />
      <SettingsGroup title={<T>Merge accounts</T>}>
        <SettingsRow
          title={<T>Merge two Ditto accounts</T>}
          description={
            <Switch
              fallback={
                <T>
                  Move Spaces (memories, chats, files) and purchased credits
                  into one account. The other account is then deleted.
                </T>
              }
            >
              <Match when={locks().accountMergeOpen}>
                <T>
                  Finish or cancel the open merge request above before starting
                  another.
                </T>
              </Match>
            </Switch>
          }
          action={
            <ModalButton
              variant="outline"
              fixedWidth
              disabled={locks().accountMergeOpen}
              onClick={() => setWizardOpen(true)}
              data-testid="open-account-merge"
            >
              <T>Merge accounts</T>
            </ModalButton>
          }
        />
      </SettingsGroup>
      <SettingsGroup title={<T>Merge Spaces</T>}>
        <SettingsRow
          title={<T>Combine two of your Spaces</T>}
          description={
            <Switch
              fallback={
                <T>
                  Memories, chats, files and agents move into another Space;
                  sharing settings don't. The Space you merge is then deleted.
                </T>
              }
            >
              <Match when={locks().accountMergeRunning}>
                <T>Wait for the account merge above to finish.</T>
              </Match>
              <Match when={spaces.state() === "error"}>
                <T>Your Spaces couldn't load.</T>
              </Match>
              <Match when={spaces.state() === "loading"}>
                <T>Loading your Spaces…</T>
              </Match>
              <Match when={spaces().length === 0}>
                <T>
                  You have only your personal Space. Create another Space to
                  merge it later.
                </T>
              </Match>
            </Switch>
          }
          action={
            <Switch
              fallback={
                <ModalButton
                  variant="outline"
                  fixedWidth
                  disabled={
                    locks().accountMergeRunning ||
                    spaces.state() !== "ready" ||
                    spaces().length === 0
                  }
                  onClick={() => setSpacesOpen(true)}
                  data-testid="open-space-merge"
                >
                  <T>Merge Spaces</T>
                </ModalButton>
              }
            >
              <Match
                when={
                  spaces.state() === "error" && !locks().accountMergeRunning
                }
              >
                <ModalButton
                  variant="outline"
                  fixedWidth
                  onClick={() => spaces.retry()}
                  data-testid="space-merge-retry"
                >
                  <T>Try again</T>
                </ModalButton>
              </Match>
            </Switch>
          }
        />
      </SettingsGroup>
      <AccountMergeWizard open={wizardOpen()} onOpenChange={setWizardOpen} />
      <SpaceMergeDialog open={spacesOpen()} onOpenChange={setSpacesOpen} />
    </>
  )
}

export default MergeSettingsGroups
