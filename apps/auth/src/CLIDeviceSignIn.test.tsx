import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import CLIDeviceSignIn from "./CLIDeviceSignIn"
import type {
  AuthDeviceContext,
  AuthDevicePage,
  AuthPageData,
} from "./contracts"

afterEach(cleanup)

describe("heyditto CLI device sign-in page (DITTO-3976)", () => {
  it("lists requested permissions unticked and posts exactly the ticked ones", async () => {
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

    const trash = screen.getByRole("checkbox", {
      name: /Move files to the trash/,
    })
    const keys = screen.getByRole("checkbox", { name: /Manage provider keys/ })
    expect(trash).not.toBeChecked()
    expect(keys).not.toBeChecked()
    fireEvent.click(trash)

    const form = trash.closest("form")!
    expect(form.getAttribute("action")).toBe("/auth/device/approve")
    const fields = new FormData(form)
    expect(fields.getAll("permission")).toEqual(["files:trash"])
    expect(fields.get("csrfToken")).toBe("qa-csrf")
    expect(fields.get("actingUserID")).toBe("person-a")
    expect(fields.get("returnTo")).toBe("/device?code=ABCD-1234")
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Cancel" }).getAttribute("formaction")
    ).toBe("/auth/device/cancel")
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
            id: "files:trash",
            title: "Move files to the trash",
            description: "Move files in your Ditto Drive to the trash.",
          },
          {
            id: "keys:manage",
            title: "Manage provider keys",
            description: "Save and remove AI provider keys.",
          },
        ],
        ...context,
      },
      ...device,
    },
  }
}
