import { mergeProps, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { ModalId } from "@/hooks/useModal"
import { version as appVersion } from "../../../package.json"
import { VERSION_COMPONENTS_BY_VERSION } from "./versionsList"
import "./WhatsNew.css"

interface WhatsNewProps {
  version?: string
}

const WhatsNew = (rawProps: WhatsNewProps) => {
  const props = mergeProps({ version: appVersion }, rawProps)

  const VersionComponent = () => VERSION_COMPONENTS_BY_VERSION[props.version]

  return (
    <Modal id={ModalId.whatsNew} title={`What's New in v${props.version}`}>
      <div class="whats-new-content">
        <Show
          when={VersionComponent()}
          fallback={
            <div class="whats-new-generic">
              <p>Welcome to Ditto version {props.version}!</p>
              <p>Check back later for detailed release notes.</p>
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
