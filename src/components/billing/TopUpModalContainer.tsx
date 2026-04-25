import { Component } from "solid-js"
import TopUpModal from "@/components/billing/TopUpModal"
import { ModalId, useModal } from "@/hooks/useModal"

/**
 * Glue component used in the App-level modal registry. Pulls the close
 * handler for `ModalId.tokenCheckout` out of context and forwards it to
 * `<TopUpModal />`.
 */
const TopUpModalContainer: Component = () => {
  const { createCloseHandler } = useModal()
  const close = createCloseHandler(ModalId.tokenCheckout)
  return <TopUpModal onClose={close} />
}

export default TopUpModalContainer
