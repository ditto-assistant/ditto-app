import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { publishResponse, templateSummary } from "@/test/spaceTemplateFixtures"

const state = vi.hoisted(() => ({
  templates: [] as unknown[],
  publish: vi.fn(),
  unpublish: vi.fn(),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

vi.mock("@/hooks/useSpaceTemplates", () => ({
  useSpaceTemplates: () => ({
    isSuccess: true,
    isError: false,
    isRefetchError: false,
    get data() {
      return { templates: state.templates }
    },
    refetch: vi.fn(),
  }),
  usePublishSpaceTemplate: () => ({
    isPending: false,
    mutate: state.publish,
  }),
  useUnpublishSpaceTemplate: () => ({
    isPending: false,
    mutate: state.unpublish,
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: state.confirm }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: state.toastSuccess, info: state.toastInfo, error: vi.fn() },
}))
vi.mock("@/components/ui/dialog", () => {
  const Wrap = (props: { children?: JSX.Element }) => (
    <div>{props.children}</div>
  )
  return {
    Dialog: (props: { open: boolean; children?: JSX.Element }) =>
      props.open ? <div role="dialog">{props.children}</div> : null,
    DialogContent: Wrap,
    DialogHeader: Wrap,
    DialogFooter: Wrap,
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
  }
})

import {
  type ManagedSpace,
  SpaceTemplatePublishCard,
} from "./SpaceTemplatePublishCard"

const personal: ManagedSpace = { appID: "app-research", name: "Research" }
const orgSpace: ManagedSpace = {
  appID: "app-ditto",
  name: "ditto",
  companyId: "org-1",
  companyName: "Omni Aura",
}

const secretRefusal = () =>
  parseDittoErrorResponse(
    new Response("", { status: 422 }),
    JSON.stringify({
      status: 422,
      code: "template_contains_secret",
      message: "found sk-live-SECRETVALUE",
      ref: "ref-1",
      params: {
        findings: [
          { path: "agents[0].instructions[1]", rules: ["api_key"] },
          { path: "docs[2].body", rules: ["private_key"] },
        ],
      },
    })
  )

const status = () => screen.getByTestId("space-template-status")
const openDialog = (label: string) => {
  fireEvent.click(screen.getByRole("button", { name: label }))
  flush()
  return within(screen.getByRole("dialog"))
}

beforeEach(() => {
  state.templates = []
  state.publish.mockReset()
  state.unpublish.mockReset()
  state.confirm.mockReset()
  state.toastSuccess.mockReset()
  state.toastInfo.mockReset()
})
afterEach(() => {
  cleanup()
  flush()
})

describe("SpaceTemplatePublishCard", () => {
  it("says a Space is not a template, and offers only Private for a personal one", async () => {
    state.publish.mockResolvedValue(
      publishResponse({ dryRun: true, template: null, version: null })
    )
    render(() => <SpaceTemplatePublishCard space={personal} />)
    flush()
    expect(status()).toHaveTextContent("Not a template")
    const dialog = openDialog("Use as template")
    expect(dialog.getByLabelText(/Private/)).toBeChecked()
    expect(dialog.queryByLabelText(/Shared with/)).toBeNull()
    await waitFor(() => expect(state.publish).toHaveBeenCalledTimes(1))
  })

  it("runs a dry run first, shows its contents, then publishes on confirm", async () => {
    state.publish
      .mockResolvedValueOnce(
        publishResponse({ dryRun: true, template: null, version: null })
      )
      .mockResolvedValueOnce(
        publishResponse({ dryRun: true, template: null, version: null })
      )
      .mockResolvedValueOnce(publishResponse({ version: 1 }))
    render(() => <SpaceTemplatePublishCard space={orgSpace} />)
    flush()
    const dialog = openDialog("Use as template")
    await waitFor(() =>
      expect(state.publish).toHaveBeenCalledWith({
        spaceAppId: "app-ditto",
        name: "ditto",
        description: "",
        visibility: "private",
        dryRun: true,
      })
    )
    await waitFor(() =>
      expect(dialog.getByTestId("space-template-agents")).toHaveTextContent(
        "Research lead"
      )
    )
    expect(dialog.getByTestId("space-template-excluded")).toHaveTextContent(
      "Memories (214)"
    )

    // Inputs edited after the dry run are checked again before they publish.
    fireEvent.click(dialog.getByLabelText(/Shared with Omni Aura/))
    fireEvent.input(dialog.getByLabelText("Template name"), {
      target: { value: "Ditto starter" },
    })
    flush()
    fireEvent.click(dialog.getByRole("button", { name: "Check changes" }))
    await waitFor(() => expect(state.publish).toHaveBeenCalledTimes(2))
    expect(state.publish.mock.calls[1][0]).toMatchObject({
      name: "Ditto starter",
      visibility: "company",
      dryRun: true,
    })
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Publish" })).toBeEnabled()
    )
    fireEvent.click(dialog.getByRole("button", { name: "Publish" }))
    await waitFor(() => expect(state.publish).toHaveBeenCalledTimes(3))
    expect(state.publish.mock.calls[2][0]).toEqual({
      spaceAppId: "app-ditto",
      name: "Ditto starter",
      description: "",
      visibility: "company",
      dryRun: false,
    })
    await waitFor(() =>
      expect(state.toastSuccess).toHaveBeenCalledWith(
        "Research desk is now a template"
      )
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("reports an update that changed nothing", async () => {
    state.templates = [
      templateSummary({
        sourceSpace: { appID: "app-research", name: "Research" },
      }),
    ]
    state.publish
      .mockResolvedValueOnce(
        publishResponse({ dryRun: true, template: null, unchanged: true })
      )
      .mockResolvedValueOnce(publishResponse({ unchanged: true, version: 2 }))
    render(() => <SpaceTemplatePublishCard space={personal} />)
    flush()
    expect(status()).toHaveTextContent("Template, private, version 2")
    const dialog = openDialog("Update template")
    await waitFor(() =>
      expect(
        dialog.getByText("Nothing changed since the last version.")
      ).toBeTruthy()
    )
    fireEvent.click(dialog.getByRole("button", { name: "Publish update" }))
    await waitFor(() =>
      expect(state.toastInfo).toHaveBeenCalledWith(
        "Nothing changed since version 2, so the template stays as it is."
      )
    )
    expect(state.toastSuccess).not.toHaveBeenCalled()
  })

  it("lists where secrets were found, by path only, and holds the publish", async () => {
    state.publish.mockRejectedValueOnce(secretRefusal())
    render(() => <SpaceTemplatePublishCard space={personal} />)
    flush()
    const dialog = openDialog("Use as template")
    const findings = await waitFor(() =>
      dialog.getByTestId("space-template-secret-findings")
    )
    expect(findings).toHaveTextContent("agents[0].instructions[1]")
    expect(findings).toHaveTextContent("docs[2].body")
    expect(screen.getByRole("dialog").textContent).not.toContain("SECRETVALUE")
    expect(screen.getByRole("dialog").textContent).not.toContain("api_key")
    expect(dialog.getByRole("button", { name: "Publish" })).toBeDisabled()

    state.publish.mockResolvedValueOnce(
      publishResponse({ dryRun: true, template: null, version: null })
    )
    fireEvent.click(dialog.getByRole("button", { name: "Check again" }))
    await waitFor(() =>
      expect(dialog.queryByTestId("space-template-secret-findings")).toBeNull()
    )
    expect(dialog.getByRole("button", { name: "Publish" })).not.toBeDisabled()
  })

  it("shows a shared template's audience and stops offering it after confirming", async () => {
    state.templates = [
      templateSummary({
        id: "tpl-ditto",
        name: "Customer onboarding",
        visibility: "company",
        companyId: "org-1",
        companyName: "Omni Aura",
        latestVersion: 3,
        sourceSpace: { appID: "app-ditto", name: "ditto" },
      }),
    ]
    state.unpublish.mockResolvedValue({})
    render(() => <SpaceTemplatePublishCard space={orgSpace} />)
    flush()
    expect(status()).toHaveTextContent(
      "Template, shared with Omni Aura, version 3"
    )
    fireEvent.click(screen.getByRole("button", { name: "Stop offering" }))
    expect(state.confirm).toHaveBeenCalledTimes(1)
    const config = state.confirm.mock.calls[0][0] as {
      title: string
      variant: string
      onConfirm: () => unknown
    }
    expect(config.title).toBe("Stop offering Customer onboarding?")
    expect(config.variant).toBe("destructive")
    expect(state.unpublish).not.toHaveBeenCalled()
    await config.onConfirm()
    expect(state.unpublish).toHaveBeenCalledWith("tpl-ditto")
  })

  it("offers a retired template again", () => {
    state.templates = [
      templateSummary({
        retired: true,
        spawnable: false,
        latestVersion: 4,
        sourceSpace: { appID: "app-research", name: "Research" },
      }),
    ]
    render(() => <SpaceTemplatePublishCard space={personal} />)
    flush()
    expect(status()).toHaveTextContent(
      "No longer offered. The last version was 4."
    )
    expect(screen.getByRole("button", { name: "Offer again" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Stop offering" })).toBeNull()
  })
})
