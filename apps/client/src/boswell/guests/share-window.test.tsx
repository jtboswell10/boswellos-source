// BoswellOS page sharing (AGPL-3.0).
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import { ShareWindow } from "./share-window";
import type { GuestList, PageGuest } from "./share-api";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  link: vi.fn(),
  newLink: vi.fn(),
  resend: vi.fn(),
  contacts: vi.fn(),
}));

vi.mock("./share-api", async (orig) => {
  const actual = await orig<typeof import("./share-api")>();
  return { ...actual, pageGuestsApi: api };
});
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/hooks/use-time-ago", () => ({ useTimeAgo: () => "3 days ago" }));
vi.mock("@/features/page/queries/page-query", () => ({
  usePageQuery: () => ({ data: { id: "page-1", isBase: false } }),
}));
vi.mock("@/features/share/queries/share-query", () => ({
  useShareForPageQuery: () => ({ data: null }),
}));
vi.mock("@/features/share/components/share-modal", () => ({
  PublicShareBody: ({ readOnly }: { readOnly: boolean }) => (
    <div data-testid="public-body" data-readonly={String(readOnly)}>
      Share to web
    </div>
  ),
}));

const ana: PageGuest = {
  id: "g1",
  email: "ana@example.com",
  name: "Ana Diaz",
  role: "view",
  createdAt: "2026-12-01T00:00:00Z",
  lastSeenAt: null,
  invitedBy: { name: "Alex" },
};
const ben: PageGuest = {
  ...ana,
  id: "g2",
  email: "ben@example.com",
  name: null,
  role: "comment",
  lastSeenAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
};

function listOf(over: Partial<GuestList> = {}): GuestList {
  return { guests: [ana, ben], canShare: true, contacts: "off", ...over };
}

async function openWindow(readOnly = false) {
  const view = renderWithApp(<ShareWindow readOnly={readOnly} />);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  return view;
}

const writeText = vi.fn().mockResolvedValue(undefined);

beforeAll(() => installDomStubs({ narrow: true }));
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.list.mockResolvedValue(listOf());
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});
afterEach(() => cleanup());

describe("share window, staff", () => {
  it("shows people, when they last opened, and the public section below", async () => {
    await openWindow();
    expect(await screen.findByText("Ana Diaz")).toBeTruthy();
    expect(screen.getByText("ben@example.com")).toBeTruthy();
    expect(screen.getAllByText(/Invited by Alex/).length).toBe(2);
    expect(screen.getByText(/Not opened yet/)).toBeTruthy();
    expect(screen.getByText(/Last opened/)).toBeTruthy();
    expect(screen.getByText("Anyone with the link")).toBeTruthy();
    expect(screen.getByTestId("public-body").getAttribute("data-readonly")).toBe("false");
  });

  it("sends an invitation with the chosen role", async () => {
    const cy = { ...ana, id: "g3", email: "cy@example.com", name: null };
    api.add.mockImplementation(async () => {
      api.list.mockResolvedValue(listOf({ guests: [ana, ben, cy] }));
      return { guest: cy, link: "https://x/guest/g3/key", emailed: true };
    });
    await openWindow();
    const field = await screen.findByLabelText("Invite");
    fireEvent.change(field, { target: { value: "cy@example.com" } });
    fireEvent.change(screen.getByLabelText("What they can do"), { target: { value: "edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() =>
      expect(api.add).toHaveBeenCalledWith({
        pageId: "page-1",
        contact: "cy@example.com",
        role: "edit",
        sendEmail: true,
      }),
    );
    expect(await screen.findByText("Invitation sent to cy@example.com")).toBeTruthy();
    // the new person shows up without waiting for a reload
    expect(await screen.findByText("cy@example.com")).toBeTruthy();
  });

  it("copies the link without emailing", async () => {
    api.add.mockResolvedValue({
      guest: { ...ana, id: "g3", email: "cy@example.com" },
      link: "https://x/guest/g3/key",
      emailed: false,
    });
    await openWindow();
    fireEvent.change(await screen.findByLabelText("Invite"), {
      target: { value: "cy@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x/guest/g3/key"));
    expect(api.add.mock.calls[0][0].sendEmail).toBe(false);
  });

  it("shows the server's texting message for a cell number", async () => {
    api.add.mockRejectedValue({
      response: { data: { message: "Texting isn't set up yet. Use an email address for now." } },
    });
    await openWindow();
    fireEvent.change(await screen.findByLabelText("Invite"), {
      target: { value: "555 123 4567" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(
      await screen.findByText("Texting isn't set up yet. Use an email address for now."),
    ).toBeTruthy();
  });

  it("asks for an email or number before calling the server", async () => {
    await openWindow();
    fireEvent.change(await screen.findByLabelText("Invite"), { target: { value: "nonsense" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText("Enter an email address or a cell number.")).toBeTruthy();
    expect(api.add).not.toHaveBeenCalled();
  });

  it("shows the reason when sharing is not allowed, with no invite controls", async () => {
    api.list.mockResolvedValue(
      listOf({ canShare: false, reason: "Databases can't be shared with guests yet.", guests: [] }),
    );
    await openWindow();
    expect(await screen.findByText("Databases can't be shared with guests yet.")).toBeTruthy();
    expect(screen.queryByLabelText("Invite")).toBeNull();
    expect(screen.getByTestId("public-body")).toBeTruthy();
  });

  it("gives read-only members no invite controls and does not ask for the list", async () => {
    await openWindow(true);
    expect(await screen.findByTestId("public-body")).toBeTruthy();
    expect(screen.queryByLabelText("Invite")).toBeNull();
    expect(screen.queryByText("People with access")).toBeNull();
    expect(api.list).not.toHaveBeenCalled();
    expect(screen.getByTestId("public-body").getAttribute("data-readonly")).toBe("true");
  });

  it("changes a role at once and tells the server", async () => {
    let release!: () => void;
    api.update.mockReturnValue(new Promise<void>((r) => (release = r)));
    await openWindow();
    const select = (await screen.findByLabelText("What Ana Diaz can do")) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "edit" } });
    await waitFor(() => expect(select.value).toBe("edit"));
    expect(api.update).toHaveBeenCalledWith("g1", "edit");
    await act(async () => release());
  });

  it("puts the role back when the server refuses", async () => {
    api.update.mockRejectedValue({ response: { data: { message: "No." } } });
    await openWindow();
    const select = (await screen.findByLabelText("What Ana Diaz can do")) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "edit" } });
    await waitFor(() => expect(api.update).toHaveBeenCalled());
    await waitFor(() => expect(select.value).toBe("view"));
  });

  it("removes a person from the list at once", async () => {
    api.remove.mockImplementation(async () => {
      api.list.mockResolvedValue(listOf({ guests: [ben] }));
      return {};
    });
    await openWindow();
    fireEvent.click(await screen.findByRole("button", { name: "More for Ana Diaz" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByText("Ana Diaz")).toBeNull());
    expect(api.remove).toHaveBeenCalledWith("g1");
  });

  it("asks before making a new link, then copies it", async () => {
    api.newLink.mockResolvedValue({ link: "https://x/guest/g1/new" });
    await openWindow();
    fireEvent.click(await screen.findByRole("button", { name: "More for Ana Diaz" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New link" }));
    const dialog = await screen.findByRole("dialog", { name: "Make a new link?" });
    expect(within(dialog).getByText(/old link for ana@example.com will stop working/)).toBeTruthy();
    expect(api.newLink).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Make a new link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x/guest/g1/new"));
  });

  it("copies an existing link and sends again", async () => {
    api.link.mockResolvedValue({ link: "https://x/guest/g1/key" });
    api.resend.mockResolvedValue({});
    await openWindow();
    fireEvent.click(await screen.findByRole("button", { name: "More for Ana Diaz" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x/guest/g1/key"));
    fireEvent.click(await screen.findByRole("button", { name: "More for Ana Diaz" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send again" }));
    await waitFor(() => expect(api.resend).toHaveBeenCalledWith("g1"));
  });
});

describe("contact suggestions", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("waits for two characters and a pause, then lists matches", async () => {
    api.list.mockResolvedValue(listOf({ contacts: "ready", guests: [] }));
    api.contacts.mockResolvedValue({
      contacts: [{ name: "Dana Lee", email: "dana@example.com" }],
    });
    await openWindow();
    const field = await screen.findByLabelText("Invite");
    fireEvent.change(field, { target: { value: "d" } });
    await act(async () => vi.advanceTimersByTime(500));
    expect(api.contacts).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "da" } });
    fireEvent.change(field, { target: { value: "dan" } });
    expect(api.contacts).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(400));
    await waitFor(() => expect(api.contacts).toHaveBeenCalledTimes(1));
    expect(api.contacts).toHaveBeenCalledWith("dan");
    fireEvent.click(await screen.findByText("dana@example.com"));
    expect((field as HTMLInputElement).value).toBe("dana@example.com");
  });

  it("is a plain field with a connect link when permission is missing", async () => {
    api.list.mockResolvedValue(listOf({ contacts: "needs_permission", guests: [] }));
    await openWindow();
    const field = await screen.findByLabelText("Invite");
    fireEvent.change(field, { target: { value: "dana" } });
    await act(async () => vi.advanceTimersByTime(600));
    expect(api.contacts).not.toHaveBeenCalled();
    const link = screen.getByRole("link", { name: "Connect Google contacts" });
    expect(link.getAttribute("href")).toBe("https://planner.example.com/settings/gmail");
  });

  it("is a plain field with no link when contacts are off", async () => {
    api.list.mockResolvedValue(listOf({ contacts: "off", guests: [] }));
    await openWindow();
    fireEvent.change(await screen.findByLabelText("Invite"), { target: { value: "dana" } });
    await act(async () => vi.advanceTimersByTime(600));
    expect(api.contacts).not.toHaveBeenCalled();
    expect(screen.queryByText("Connect Google contacts")).toBeNull();
  });
});
