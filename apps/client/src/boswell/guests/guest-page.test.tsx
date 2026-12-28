// BoswellOS page sharing (AGPL-3.0).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs } from "@/boswell/tables/test-support";
import GuestPage, { POLL_MS } from "./guest-page";
import { GuestApiError, type GuestPage as Data, type GuestRole } from "./guest-api";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  sendCode: vi.fn(),
  verify: vi.fn(),
  page: vi.fn(),
  comments: vi.fn(),
  createComment: vi.fn(),
  collabToken: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("./guest-api", async (orig) => {
  const actual = await orig<typeof import("./guest-api")>();
  return { ...actual, guestApi: api };
});
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/features/page-cover/components/public-page-cover", () => ({
  PublicPageCover: () => null,
}));
vi.mock("./guest-editor", () => ({
  GuestReadonlyBody: ({ content }: { content: any }) => (
    <div data-testid="readonly-body">{content.text}</div>
  ),
  GuestEditor: ({ onAccessChanged }: { onAccessChanged: () => void }) => (
    <div data-testid="live-editor">
      <button onClick={onAccessChanged}>connection closed</button>
    </div>
  ),
}));

function pageData(role: GuestRole, over: Partial<Data["page"]> = {}): Data {
  return {
    role,
    guest: { name: "Ana Diaz", email: "ana@example.com" },
    page: {
      id: "p1",
      title: "Trip plan",
      icon: "🗺",
      coverPhoto: null,
      content: { text: "Body text" },
      updatedAt: "2026-12-22T10:00:00Z",
      ...over,
    },
  };
}

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function mount(path: string) {
  return render(
    <MantineProvider env="test">
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/guest/:grantId/:key" element={<GuestPage />} />
          <Route path="/guest/:grantId" element={<GuestPage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </MantineProvider>,
  );
}

const gone = () => new GuestApiError(404, "Not found");

beforeEach(() => {
  installDomStubs();
  Object.values(api).forEach((f) => f.mockReset());
  api.comments.mockResolvedValue([]);
  api.signOut.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("opening with the emailed link", () => {
  it("asks for a code when not signed in", async () => {
    api.start.mockResolvedValue({ maskedEmail: "a***@example.com", invitedBy: "Alex", signedIn: false });
    mount("/guest/g1/secret");
    expect(await screen.findByText("Alex shared a page with you")).toBeTruthy();
    expect(api.page).not.toHaveBeenCalled();
    // the title is not shown before the code is confirmed
    expect(screen.queryByText("Trip plan")).toBeNull();
  });

  it("opens the page when already signed in, and takes the key out of the address", async () => {
    api.start.mockResolvedValue({ maskedEmail: "a***", invitedBy: "Alex", signedIn: true });
    api.page.mockResolvedValue(pageData("view"));
    mount("/guest/g1/secret");
    expect(await screen.findByRole("heading", { name: "Trip plan" })).toBeTruthy();
    expect((await screen.findByTestId("readonly-body")).textContent).toBe("Body text");
    expect(screen.getByTestId("where").textContent).toBe("/guest/g1");
    expect(screen.getByText("Signed in as ana@example.com")).toBeTruthy();
    expect(screen.getByText("BoswellOS")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("says the link doesn't work when the server doesn't know it", async () => {
    api.start.mockRejectedValue(gone());
    mount("/guest/g1/wrong");
    expect(
      await screen.findByText("This link doesn't work any more. Ask the person who shared it for a new one."),
    ).toBeTruthy();
  });

  it("without a key and without a cookie, points to the email", async () => {
    api.page.mockRejectedValue(new GuestApiError(401, ""));
    mount("/guest/g1");
    expect(await screen.findByText("Open the link in the email we sent you to see this page.")).toBeTruthy();
    expect(api.start).not.toHaveBeenCalled();
  });

  it("without a key but with a cookie, just opens", async () => {
    api.page.mockResolvedValue(pageData("view"));
    mount("/guest/g1");
    expect(await screen.findByRole("heading", { name: "Trip plan" })).toBeTruthy();
  });

  it("signs out", async () => {
    api.page.mockResolvedValue(pageData("view"));
    mount("/guest/g1");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/You're signed out/)).toBeTruthy();
    expect(api.signOut).toHaveBeenCalledWith("g1");
  });
});

describe("by role", () => {
  it("view: title and body, no comments, title not editable", async () => {
    api.page.mockResolvedValue(pageData("view"));
    mount("/guest/g1");
    const title = await screen.findByRole("heading", { name: "Trip plan" });
    expect(title.getAttribute("contenteditable")).toBeNull();
    expect(screen.queryByText("Comments")).toBeNull();
    expect(api.comments).not.toHaveBeenCalled();
    expect(screen.getByText("You can read this page.")).toBeTruthy();
  });

  it("comment: shows comments, adds one and replies", async () => {
    api.page.mockResolvedValue(pageData("comment"));
    api.comments.mockResolvedValue([
      { id: "c1", content: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "First" }] }] }), parentCommentId: null, createdAt: "t", authorName: "Alex (guest)" },
    ]);
    api.createComment.mockImplementation(async (_g: string, content: any, parent?: string) => ({
      id: parent ? "c3" : "c2",
      content: JSON.stringify(content),
      parentCommentId: parent ?? null,
      createdAt: "t",
      authorName: "Ana Diaz (guest)",
    }));
    mount("/guest/g1");
    expect(await screen.findByText("First")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Comments" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Add a comment"), { target: { value: "Looks good" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Looks good")).toBeTruthy();
    expect(api.createComment.mock.calls[0][1]).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Looks good" }] }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Reply to Alex (guest)" }));
    fireEvent.change(screen.getByLabelText("Reply to Alex (guest)", { selector: "textarea" }), { target: { value: "Thanks" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Reply" }).pop()!);
    await waitFor(() => expect(api.createComment.mock.calls[1][2]).toBe("c1"));
    expect(await screen.findByText("Thanks")).toBeTruthy();
  });

  it("edit: opens the live editor and no polling is needed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.page.mockResolvedValue(pageData("edit"));
    mount("/guest/g1");
    expect(await screen.findByTestId("live-editor")).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(POLL_MS * 3));
    expect(api.page).toHaveBeenCalledTimes(1);
  });
});

describe("access changing while the page is open", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));

  it("replaces the page with the link message when access is removed (poll)", async () => {
    api.page.mockResolvedValueOnce(pageData("view"));
    mount("/guest/g1");
    await screen.findByRole("heading", { name: "Trip plan" });
    api.page.mockRejectedValue(new GuestApiError(403, ""));
    await act(async () => vi.advanceTimersByTime(POLL_MS + 100));
    expect(await screen.findByText(/This link doesn't work any more/, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText("Body text")).toBeNull();
  });

  it("treats a 401 or 404 the same way", async () => {
    for (const status of [401, 404]) {
      cleanup();
      api.page.mockReset();
      api.page.mockResolvedValueOnce(pageData("comment"));
      mount("/guest/g1");
      await screen.findByRole("heading", { name: "Trip plan" });
      api.page.mockRejectedValue(new GuestApiError(status, ""));
      await act(async () => vi.advanceTimersByTime(POLL_MS + 100));
      expect(await screen.findByText(/This link doesn't work any more/)).toBeTruthy();
    }
  });

  it("keeps the page when a poll fails for some other reason", async () => {
    api.page.mockResolvedValueOnce(pageData("view"));
    mount("/guest/g1");
    await screen.findByRole("heading", { name: "Trip plan" });
    api.page.mockRejectedValue(new GuestApiError(500, "boom"));
    await act(async () => vi.advanceTimersByTime(POLL_MS + 100));
    expect(screen.getByRole("heading", { name: "Trip plan" })).toBeTruthy();
  });

  it("shows comments once a view role becomes a comment role", async () => {
    api.page.mockResolvedValueOnce(pageData("view"));
    mount("/guest/g1");
    await screen.findByRole("heading", { name: "Trip plan" });
    api.page.mockResolvedValue(pageData("comment"));
    await act(async () => vi.advanceTimersByTime(POLL_MS + 100));
    expect(await screen.findByLabelText("Add a comment", {}, { timeout: 5000 })).toBeTruthy();
  });

  it("drops back from the editor when the role changes", async () => {
    api.page.mockResolvedValueOnce(pageData("edit"));
    mount("/guest/g1");
    const button = await screen.findByText("connection closed");
    // the server closed the editor's connection because the role changed
    api.page.mockResolvedValue(pageData("comment"));
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTestId("live-editor")).toBeNull());
    expect(await screen.findByTestId("readonly-body")).toBeTruthy();
    expect(screen.getByLabelText("Add a comment")).toBeTruthy();
  });

  it("shows the link message when the editor's connection closes because access was removed", async () => {
    api.page.mockResolvedValueOnce(pageData("edit"));
    mount("/guest/g1");
    const button = await screen.findByText("connection closed");
    api.page.mockRejectedValue(new GuestApiError(404, ""));
    fireEvent.click(button);
    expect(await screen.findByText(/This link doesn't work any more/)).toBeTruthy();
  });

  it("stays in the editor when the connection closes but access is unchanged", async () => {
    api.page.mockResolvedValue(pageData("edit"));
    mount("/guest/g1");
    fireEvent.click(await screen.findByText("connection closed"));
    await waitFor(() => expect(api.page).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("live-editor")).toBeTruthy();
  });
});
