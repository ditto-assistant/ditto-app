import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyMember } from "@heyditto/api-client";
import { MemberMetadataEditor } from "./PeoplePanels";

describe("organization-neutral member metadata editor", () => {
  afterEach(cleanup);

  const member: CompanyMember = {
    id: "member-1",
    userUid: "copywriter-uid",
    email: "copywriter@example.test",
    role: "member",
    name: "Copywriter",
    handle: "copywriter",
    status: "active",
    createdAt: "2026-10-04T00:00:00Z",
    metadata: { team: "marketing", backroom: { emailRole: "operator", other: true } },
  };

  function open(metadata: Record<string, unknown> = member.metadata ?? {}) {
    const save = vi.fn();
    // An organization identifier must never opt this generic editor into an app-specific UI.
    const props = {
      companySlug: "omniaura",
      member: { ...member, metadata },
      onClose: () => {},
      onSave: save,
      saving: false,
    };
    render(() => <MemberMetadataEditor {...props} />);
    return save;
  }

  it("offers only the generic JSON editor, including for OmniAura", () => {
    open();
    expect(screen.queryByLabelText("Email role")).toBeNull();
    expect(screen.queryByText(/Backroom emails/)).toBeNull();
    expect(screen.getByTestId("member-metadata-editor")).toBeTruthy();
  });

  it("preserves existing internal-app attributes on save", () => {
    const save = open();
    fireEvent.click(screen.getByRole("button", { name: "Save metadata" }));
    expect(save).toHaveBeenCalledWith(member.metadata);
    expect(member.role).toBe("member");
  });

  it("lets administrators edit arbitrary organization attributes", () => {
    const save = open();
    const metadata = { team: "content", internalApp: { access: "editor" }, enabled: true };
    fireEvent.input(screen.getByTestId("member-metadata-editor"), {
      target: { value: JSON.stringify(metadata) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save metadata" }));
    expect(save).toHaveBeenCalledWith(metadata);
  });

  it.each(["[]", "null", "42", "not-json"])("rejects non-object input %s", (text) => {
    const save = open();
    fireEvent.input(screen.getByTestId("member-metadata-editor"), { target: { value: text } });
    expect(
      (screen.getByRole("button", { name: "Save metadata" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText("Metadata must be a JSON object.")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("clears metadata only when the administrator explicitly clears the editor", () => {
    const save = open();
    fireEvent.input(screen.getByTestId("member-metadata-editor"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save metadata" }));
    expect(save).toHaveBeenCalledWith({});
  });
});
