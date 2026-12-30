import "@testing-library/jest-dom/vitest"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import CLIDeviceSignIn from "./CLIDeviceSignIn"
import type {
  AuthDeviceContext,
  AuthDevicePage,
  AuthPageData,
} from "./contracts"

afterEach(cleanup)

describe("heyditto CLI device sign-in page (DITTO-3976, DITTO-4008)", () => {
  it("groups requested permissions unticked with risk badges and per-group allow-all", async () => {
    render(() => <CLIDeviceSignIn page={authPage()} />)
    expect(
      await screen.findByRole("heading", { name: "Sign in to the Ditto CLI" })
    ).toBeVisible()
    expect(screen.getByTestId("auth-cli-device-code")).toHaveTextContent(
      "ABCD-1234"
    )
    expect(screen.getByText("heyditto-cli 3.40.0")).toBeVisible()
    expect(screen.getByText("studio-mac")).toBeVisible()
    expect(screen.getByText("a@fixture.invalid")).toBeVisible()
    expect(screen.getByTestId("auth-cli-device-unverified")).toBeVisible()
    expect(screen.getByText("This sign-in also asks to:")).toBeVisible()

    // Files group has 3 scopes -> shows group header + Allow all toggle + risk badges
    // and server-localized counter templates for progressive client updates.
    const filesGroup = screen.getByTestId("auth-cli-perm-group-files")
    expect(within(filesGroup).getByText("Files")).toBeVisible()
    expect(
      filesGroup.querySelector("[data-permission-group-count='files']")
    ).toHaveAttribute(
      "data-permission-group-template",
      "__CHECKED__ of __TOTAL__ selected"
    )
    expect(
      screen
        .getByTestId("auth-cli-device-permissions")
        .querySelector("[data-permission-summary='true']")
    ).toHaveAttribute(
      "data-permission-summary-template",
      "__CHECKED__ of __TOTAL__ allowed"
    )
    const filesAllowAll = within(filesGroup).getByRole("checkbox", {
      name: /Allow all/,
    })
    expect(filesAllowAll).not.toBeChecked()
    expect(filesAllowAll).toHaveAttribute("name", "permission_group_all")
    expect(filesAllowAll).toHaveAttribute("value", "files")

    expect(
      within(screen.getByTestId("auth-cli-perm-files:trash")).getByText(
        "Sensitive"
      )
    ).toBeVisible()
    expect(
      within(screen.getByTestId("auth-cli-perm-files:purge")).getByText(
        "High impact"
      )
    ).toBeVisible()

    // Endpoints group has 1 scope -> shows group header without redundant Allow all.
    const endpointsGroup = screen.getByTestId("auth-cli-perm-group-endpoints")
    expect(within(endpointsGroup).getByText("Endpoints & Keys")).toBeVisible()
    expect(
      within(endpointsGroup).queryByRole("checkbox", { name: /Allow all/ })
    ).toBeNull()

    const trash = screen.getByRole("checkbox", {
      name: /Move files to the trash/,
    })
    const keys = screen.getByRole("checkbox", {
      name: /Manage AI provider keys/,
    })
    expect(trash).not.toBeChecked()
    expect(keys).not.toBeChecked()
    fireEvent.click(trash)

    const form = trash.closest("form")!
    expect(form.getAttribute("action")).toBe("/auth/device/approve")
    const fields = new FormData(form)
    expect(fields.getAll("permission")).toEqual(["files:trash"])
    expect(fields.getAll("permission_group_all")).toEqual([])
    expect(fields.get("csrfToken")).toBe("qa-csrf")
    expect(fields.get("actingUserID")).toBe("person-a")
    expect(fields.get("returnTo")).toBe("/device?code=ABCD-1234")
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Cancel" }).getAttribute("formaction")
    ).toBe("/auth/device/cancel")
  })

  it("names the basic permissions that come with every sign-in", () => {
    render(() => (
      <CLIDeviceSignIn
        page={authPage({
          permissions: [],
          alsoGranted: [
            { id: "memories:read", title: "Read memories", description: "" },
            {
              id: "spaces:write",
              title: "Change spaces",
              description: "",
              risk: "sensitive",
            },
          ],
        })}
      />
    ))
    const basics = screen.getByTestId("auth-cli-device-basics")
    expect(basics.textContent).toContain("Read memories")
    expect(basics.querySelector("input")).toBeNull()
    expect(basics.querySelectorAll("[data-risk]")).toHaveLength(1)
    expect(basics.querySelector('[data-risk="sensitive"]')).not.toBeNull()
  })

  it("leaves out the permissions section when the CLI asked for none", () => {
    render(() => <CLIDeviceSignIn page={authPage({ permissions: [] })} />)
    expect(screen.queryByTestId("auth-cli-device-permissions")).toBeNull()
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible()
  })

  it("says a keys sign-in can manage provider keys", () => {
    render(() => <CLIDeviceSignIn page={authPage({ intent: "keys" })} />)
    expect(
      screen.getByRole("heading", {
        name: "Sign in with access to your provider keys",
      })
    ).toBeVisible()
    expect(screen.getByTestId("auth-cli-device-key-access")).toHaveTextContent(
      "save, replace, turn off and remove the AI provider keys"
    )
  })

  it("tells the person to return to the terminal after approval", () => {
    render(() => (
      <CLIDeviceSignIn page={authPage({}, { outcome: "approved" })} />
    ))
    expect(
      screen.getByRole("heading", { name: "You're signed in" })
    ).toBeVisible()
    expect(screen.getByTestId("auth-cli-device-approved")).toHaveTextContent(
      "You're signed in. Return to your terminal."
    )
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
  })

  it("explains an expired code without an approval form", () => {
    render(() => <CLIDeviceSignIn page={authPage({ status: "expired" })} />)
    expect(screen.getByTestId("auth-cli-device-expired")).toHaveTextContent(
      "This sign-in code has expired. Run heyditto login again."
    )
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
  })

  it("explains an already-approved code", () => {
    render(() => <CLIDeviceSignIn page={authPage({ status: "approved" })} />)
    expect(
      screen.getByTestId("auth-cli-device-already-approved")
    ).toHaveTextContent("This sign-in was already approved.")
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
  })

  it("explains an unknown or used code", () => {
    render(() => (
      <CLIDeviceSignIn
        page={authPage({}, { context: null, lookup: "not_found" })}
      />
    ))
    expect(
      screen.getByText(
        "This sign-in code was already used or has expired. Run heyditto login again."
      )
    ).toBeVisible()
  })

  it("confirms a cancelled sign-in approved nothing", () => {
    render(() => (
      <CLIDeviceSignIn page={authPage({}, { outcome: "cancelled" })} />
    ))
    expect(
      screen.getByRole("heading", { name: "Sign-in not approved" })
    ).toBeVisible()
    expect(screen.getByText(/You can close this tab/)).toBeVisible()
  })
})

function authPage(
  context: Partial<AuthDeviceContext> = {},
  device: Partial<AuthDevicePage> = {}
): AuthPageData {
  return {
    path: "/device",
    returnTo: "/device?code=ABCD-1234",
    csrfToken: "qa-csrf",
    error: null,
    microsoftEnabled: false,
    appURL: "https://app.heyditto.ai/",
    session: {
      userID: "person-a",
      email: "a@fixture.invalid",
      emailVerified: true,
      canAccess: true,
      accounts: [],
    },
    device: {
      userCode: "ABCD-1234",
      lookup: "ok",
      context: {
        userCode: "ABCD-1234",
        status: "pending",
        intent: "login",
        client: "heyditto-cli",
        clientVersion: "3.40.0",
        hostname: "studio-mac",
        clientUnverified: true,
        networkMismatch: false,
        permissions: [
          {
            id: "files:read",
            group: "files",
            groupTitle: "Files",
            title: "Read Space files",
            description: "List and read files in spaces you can view.",
            risk: "standard",
          },
          {
            id: "files:trash",
            group: "files",
            groupTitle: "Files",
            title: "Move files to the trash",
            description: "Move files in your Ditto Drive to the trash.",
            risk: "sensitive",
          },
          {
            id: "files:purge",
            group: "files",
            groupTitle: "Files",
            title: "Permanently delete trashed Space files",
            description: "Permanently remove trashed files. Cannot be undone.",
            risk: "high",
          },
          {
            id: "endpoints:keys",
            group: "endpoints",
            groupTitle: "Endpoints & Keys",
            title: "Manage AI provider keys",
            description: "Save and remove AI provider keys.",
            risk: "high",
          },
        ],
        ...context,
      },
      ...device,
    },
  }
}
