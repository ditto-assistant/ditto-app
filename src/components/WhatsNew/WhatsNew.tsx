import { mergeProps, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { ModalId } from "@/hooks/useModal"
import { msg, T, useT, Var } from "@/i18n"
import { version as appVersion } from "../../../package.json"
import { VERSION_COMPONENTS_BY_VERSION } from "./versionsList"
import "./WhatsNew.css"

interface WhatsNewProps {
  version?: string
}

const WhatsNew = (rawProps: WhatsNewProps) => {
  const props = mergeProps({ version: appVersion }, rawProps)
  const t = useT()

  const VersionComponent = () => VERSION_COMPONENTS_BY_VERSION[props.version]

  return (
    <Modal
      id={ModalId.whatsNew}
      title={t(msg("What's New in v{{version}}"), { version: props.version })}
    >
      <div class="whats-new-content">
        <Show
          when={VersionComponent()}
          fallback={
            <div class="whats-new-generic">
              <p>
                <T>
                  Welcome to Ditto version <Var>{props.version}</Var>!
                </T>
              </p>
              <p>
                <T>Check back later for detailed release notes.</T>
              </p>
            </div>
          }
        >
          {(Component) => {
            const Comp = Component()
            return <Comp />
          }}
        </Show>
      </div>
    </Modal>
  )
}

export default WhatsNew
