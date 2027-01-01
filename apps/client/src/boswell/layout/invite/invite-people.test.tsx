// BoswellOS layout (AGPL-3.0).
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import WorkspaceInviteModal from "@/features/workspace/components/members/components/workspace-invite-modal";
import { InvitePeopleModal } from "./invite-people-modal";

const api = vi.hoisted(() => ({ createInvitation: vi.fn(), previewInvitation: vi.fn() }));
const state = vi.hoisted(() => ({ isAdmin: true }));

vi.mock("@/features/workspace/services/workspace-service", () => api);
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/hooks/use-user-role.tsx", () => ({ default: () => ({ isAdmin: state.isAdmin }) }));
vi.mock("@/boswell/layout/use-layout", () => ({ useIsPhone: () => false }));
vi.mock("@/features/group/components/multi-group-select.tsx", () => ({
  MultiGroupSelect: ({ onChange }: { onChange: (ids: string[]) => void }) => (
    <button onClick={() => onChange(["g1"])}>pick group</button>
  ),
}));
vi.mock("@/features/space/queries/space-query.ts", () => ({
  useGetSpacesQuery: () => ({
    isLoading: false,
    isError: false,
    data: {
      items: [
        { id: "family", name: "Family", membership: { role: "admin" } },
        { id: "work", name: "Work", membership: { role: "admin" } },
        { id: "readonly", name: "Read only", membership: { role: "writer" } },
        { id: "mine", name: "My private space", isPersonal: true, membership: { role: "admin" } },
      ],
    },
  }),
}));

const names: Record<string, string> = { family: "Family", work: "Work" };
const onClose = vi.fn();

beforeEach(() => {
  installDomStubs();
  state.isAdmin = true;
  onClose.mockReset();
  api.createInvitation.mockReset().mockResolvedValue({ notInvited: [] });
  api.previewInvitation.mockReset().mockImplementation(async ({ groupIds, spaceIds }) => ({
    spaces: spaceIds.map((id: string) => ({ id, name: names[id] })),
    otherCount: groupIds.length,
  }));
});
afterEach(() => {
  notifications.clean();
  notifications.cleanQueue();
  cleanup();
});

const mount = (spaceId?: string) =>
  renderWithApp(<InvitePeopleModal opened onClose={onClose} spaceId={spaceId} />);
const sendButton = () => screen.getByRole("button", { name: "Send invitation" }) as HTMLButtonElement;
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

function addEmail(value: string, leave = true) {
  const field = screen.getByLabelText("Email addresses", { selector: "input" });
  field.focus();
  fireEvent.change(field, { target: { value } });
  if (leave) fireEvent.blur(field);
}

describe("inviting people", () => {
  it("offers only spaces the person manages, none ticked", async () => {
    mount();
    expect(await screen.findByText("Only their own private space.")).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(box("Family").checked).toBe(false);
    expect(box("Work").checked).toBe(false);
  });

  it("ticks the space it was opened for, but not one the person can't share", async () => {
    mount("family");
    expect(box("Family").checked).toBe(true);
    expect(await screen.findByText("Family, and their own private space.")).toBeTruthy();
    cleanup();
    mount("mine");
    await screen.findByText("Only their own private space.");
    expect(api.previewInvitation).toHaveBeenLastCalledWith({ groupIds: [], spaceIds: [] });
  });

  it("can't be sent until the answer matches what is ticked", async () => {
    mount();
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    let release!: (value: unknown) => void;
    api.previewInvitation.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    fireEvent.click(box("Family"));
    await waitFor(() => expect(sendButton().disabled).toBe(true));
    expect(screen.queryByText("Only their own private space.")).toBeNull();
    release({ spaces: [{ id: "family", name: "Family" }], otherCount: 0 });
    expect(await screen.findByText("Family, and their own private space.")).toBeTruthy();
    expect(sendButton().disabled).toBe(false);
  });

  it("can't be sent when the check fails", async () => {
    api.previewInvitation.mockRejectedValue(new Error("down"));
    mount();
    expect(await screen.findByText(/We couldn't check what they will see/)).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
  });

  it("counts spaces a group opens that the person can't open", async () => {
    mount("family");
    fireEvent.click(screen.getByRole("button", { name: "More choices" }));
    fireEvent.click(screen.getByText("pick group"));
    expect(
      await screen.findByText(
        "Family, 1 other space you can't open yourself, and their own private space.",
      ),
    ).toBeTruthy();
  });

  it("sends the emails, spaces and what they may do", async () => {
    mount("family");
    addEmail("ann@example.com");
    fireEvent.click(screen.getByRole("radio", { name: "Only read" }));
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.createInvitation).toHaveBeenCalledWith({
      role: "member",
      emails: ["ann@example.com"],
      groupIds: [],
      spaceIds: ["family"],
      spaceRole: "reader",
    });
  });

  it("counts an address still being typed when Send is tapped", async () => {
    mount();
    addEmail("ann@example.com", false);
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.createInvitation).toHaveBeenCalledTimes(1));
    expect(api.createInvitation.mock.calls[0][0].emails).toEqual(["ann@example.com"]);
  });

  it("names a wrong address instead of dropping it", async () => {
    mount();
    addEmail("ann@example");
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    expect(await screen.findByText("Check these email addresses: ann@example")).toBeTruthy();
    expect(api.createInvitation).not.toHaveBeenCalled();
  });

  it("keeps the form open when the server refuses", async () => {
    api.createInvitation.mockRejectedValue({ response: { data: { message: "No" } } });
    mount();
    addEmail("ann@example.com");
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    expect(await screen.findByText("No")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says who was not invited, and doesn't claim it was sent", async () => {
    api.createInvitation.mockResolvedValue({ notInvited: ["ann@example.com"] });
    mount();
    addEmail("ann@example.com");
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    expect(await screen.findByText(/^Not sent to ann@example.com/)).toBeTruthy();
    expect(screen.queryByText("Invitation sent")).toBeNull();
  });

  it("shows nothing to people who may not invite", () => {
    state.isAdmin = false;
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    renderWithApp(<WorkspaceInviteModal />);
    expect(screen.queryByRole("button", { name: "Invite people" })).toBeNull();
  });
});
