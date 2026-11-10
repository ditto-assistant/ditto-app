import { createSignal, Show } from "solid-js"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { T } from "@/i18n"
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
  return (
    <>
      <AccountMergeRequests />
      <SettingsGroup title={<T>Merge accounts</T>}>
        <SettingsRow
          title={<T>Merge two Ditto accounts</T>}
          description={
            <T>
              Move Spaces, chats, files and purchased credits into one account.
              The other account is then deleted.
            </T>
          }
          action={
            <ModalButton
              variant="outline"
              fixedWidth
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
            <Show
              when={spaces().length > 0}
              fallback={
                <T>
                  You have only your personal Space. Create another Space to
                  merge it later.
                </T>
              }
            >
              <T>
                One Space's memories, chats and files move into another. The
                Space you merge is then deleted.
              </T>
            </Show>
          }
          action={
            <ModalButton
              variant="outline"
              fixedWidth
              disabled={spaces().length === 0}
              onClick={() => setSpacesOpen(true)}
              data-testid="open-space-merge"
            >
              <T>Merge Spaces</T>
            </ModalButton>
          }
        />
      </SettingsGroup>
      <AccountMergeWizard open={wizardOpen()} onOpenChange={setWizardOpen} />
      <SpaceMergeDialog open={spacesOpen()} onOpenChange={setSpacesOpen} />
    </>
  )
}

export default MergeSettingsGroups
