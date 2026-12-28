// BoswellOS two-step sign-in (AGPL-3.0).
import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs } from "@/boswell/tables/test-support";
import { TwoStepSettings } from "./two-step-settings";
import { TwoStepChallengePage } from "./two-step-challenge-page";

const api = vi.hoisted(() => ({
  status: vi.fn(),
  start: vi.fn(),
  enable: vi.fn(),
  newCodes: vi.fn(),
  disable: vi.fn(),
  verify: vi.fn(),
}));
const qr = vi.hoisted(() => ({ toDataURL: vi.fn() }));

vi.mock("./two-step-api", async (orig) => {
  const actual = await orig<typeof import("./two-step-api")>();
  return { ...actual, twoStepApi: api };
});
vi.mock("qrcode", () => ({ default: qr, ...qr }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
// The real layout pulls in the paid-edition banner code; the page itself is what is under test.
vi.mock("@/features/auth/components/auth-layout.tsx", () => ({
  AuthLayout: ({ children }: any) => <main>{children}</main>,
}));

const CODES = Array.from({ length: 10 }, (_, i) => `ABCD${i}-EFGH${i}`.replace(/0/g, "2").replace(/1/g, "3"));

function failure(status: number, message: string) {
  return { response: { status, data: { message } } };
}

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

function renderAt(ui: ReactElement, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <MantineProvider env="test">
      <Notifications />
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={ui} />
            <Route path="/login/mfa" element={ui} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

beforeAll(() => installDomStubs());
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  qr.toDataURL.mockReset().mockResolvedValue("data:image/png;base64,AAAA");
});
afterEach(() => {
  cleanup();
  notifications.clean();
});

describe("My Profile: Two-step sign-in", () => {
  it("says Off with a Turn on button", async () => {
    api.status.mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    renderAt(<TwoStepSettings />);
    expect(await screen.findByText("Off")).toBeTruthy();
    expect(screen.getByText("Two-step sign-in")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
  });

  it("says On with the codes left, and both change buttons", async () => {
    api.status.mockResolvedValue({ enabled: true, recoveryCodesLeft: 7 });
    renderAt(<TwoStepSettings />);
    expect(await screen.findByText("On")).toBeTruthy();
    expect(screen.getByText("7 recovery codes left.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New recovery codes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns at 3 or fewer codes", async () => {
    api.status.mockResolvedValue({ enabled: true, recoveryCodesLeft: 3 });
    renderAt(<TwoStepSettings />);
    expect((await screen.findByRole("alert")).textContent).toBe("Only 3 recovery codes left. Make new ones.");
  });

  it("walks through turning on: password, QR and code, recovery codes that must be saved", async () => {
    api.status.mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    api.start.mockResolvedValue({ secret: "ABCDEFGHIJKLMNOP", uri: "otpauth://totp/BoswellOS:a%40b.co?secret=ABCDEFGHIJKLMNOP" });
    api.enable.mockResolvedValue({ recoveryCodes: CODES });
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));

    // 1. password
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "hunter22" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledWith("hunter22"));

    // 2. QR (black on white), the key as text with Copy, and a code field
    const image = await within(dialog).findByAltText("QR code for your authenticator app");
    expect(image.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(qr.toDataURL).toHaveBeenCalledWith(
      "otpauth://totp/BoswellOS:a%40b.co?secret=ABCDEFGHIJKLMNOP",
      expect.objectContaining({ color: { dark: "#000000", light: "#ffffff" } }),
    );
    expect(within(dialog).getByText("ABCD EFGH IJKL MNOP")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeTruthy();
    const field = within(dialog).getByLabelText("Code from the app") as HTMLInputElement;
    expect(field.getAttribute("autocomplete")).toBe("one-time-code");
    expect(field.getAttribute("inputmode")).toBe("numeric");
    const turnOn = within(dialog).getByRole("button", { name: "Turn on" });
    expect((turnOn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "123 456" } });
    expect(field.value).toBe("123456");
    fireEvent.click(turnOn);
    await waitFor(() => expect(api.enable).toHaveBeenCalledWith("123456"));

    // 3. recovery codes, Copy and Download, and a box that gates Done
    expect(await within(dialog).findAllByTestId("recovery-code")).toHaveLength(10);
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeTruthy();
    const done = within(dialog).getByRole("button", { name: "Done" }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText("I've saved these codes"));
    expect(done.disabled).toBe(false);
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // the page asked again, so it can say On
    expect(api.status.mock.calls.length).toBeGreaterThan(1);
  });

  it("shows a wrong password and a wrong code in the window and stays on the step", async () => {
    api.status.mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    api.start.mockRejectedValueOnce(failure(400, "That password didn't work."));
    api.start.mockResolvedValue({ secret: "ABCDEFGHIJKLMNOP", uri: "otpauth://x" });
    api.enable.mockRejectedValue(failure(400, "That code didn't work."));
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "nope" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("That password didn't work.");
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "right" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    fireEvent.change(await within(dialog).findByLabelText("Code from the app"), { target: { value: "000000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("That code didn't work.");
    expect(within(dialog).queryAllByTestId("recovery-code")).toHaveLength(0);
  });

  it("closing on the recovery codes warns that they won't be shown again, and can go back", async () => {
    api.status.mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    api.start.mockResolvedValue({ secret: "ABCDEFGHIJKLMNOP", uri: "otpauth://x" });
    api.enable.mockResolvedValue({ recoveryCodes: CODES });
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "pw" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    fireEvent.change(await within(dialog).findByLabelText("Code from the app"), { target: { value: "123456" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));
    await within(dialog).findAllByTestId("recovery-code");

    fireEvent.keyDown(dialog, { key: "Escape" });
    const warning = await within(dialog).findByRole("alert");
    expect(warning.textContent).toContain("These codes won't be shown again");
    fireEvent.click(within(dialog).getByRole("button", { name: "Go back to the codes" }));
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
    expect(within(dialog).getAllByTestId("recovery-code")).toHaveLength(10);

    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Close anyway" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closing before the codes does not warn", async () => {
    api.status.mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("turning off asks for password and code", async () => {
    api.status.mockResolvedValue({ enabled: true, recoveryCodesLeft: 9 });
    api.disable.mockResolvedValue({});
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Turn off" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "pw" } });
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.disable).toHaveBeenCalledWith("pw", "123456"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("new recovery codes ask for password and code, then show the new ones behind the same box", async () => {
    api.status.mockResolvedValue({ enabled: true, recoveryCodesLeft: 2 });
    api.newCodes.mockResolvedValue({ recoveryCodes: CODES });
    renderAt(<TwoStepSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "New recovery codes" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Password/), { target: { value: "pw" } });
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: "ABCDE-FGH23" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Make new codes" }));
    await waitFor(() => expect(api.newCodes).toHaveBeenCalledWith("pw", "ABCDE-FGH23"));
    expect(await within(dialog).findAllByTestId("recovery-code")).toHaveLength(10);
    expect((within(dialog).getByRole("button", { name: "Done" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Sign-in: /login/mfa", () => {
  const at = "/login/mfa?redirect=%2Fs%2Fnotes";
  beforeEach(() => window.history.pushState({}, "", at));

  it("has one field, Code, that is a one-time code with a numeric keyboard", () => {
    renderAt(<TwoStepChallengePage />, at);
    const field = screen.getByLabelText("Code") as HTMLInputElement;
    expect(field.getAttribute("autocomplete")).toBe("one-time-code");
    expect(field.getAttribute("inputmode")).toBe("numeric");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Use a recovery code" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")).toBe(
      "/login?redirect=%2Fs%2Fnotes",
    );
  });

  it("sends itself at 6 digits and goes where the redirect says", async () => {
    api.verify.mockResolvedValue({});
    renderAt(<TwoStepChallengePage />, at);
    const field = screen.getByLabelText("Code");
    fireEvent.change(field, { target: { value: "12345" } });
    expect(api.verify).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "123456" } });
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith("123456"));
    expect(api.verify).toHaveBeenCalledTimes(1);
    expect((await screen.findByTestId("where")).textContent).toBe("/s/notes");
  });

  it("goes home when there is no redirect", async () => {
    window.history.pushState({}, "", "/login/mfa");
    api.verify.mockResolvedValue({});
    renderAt(<TwoStepChallengePage />, "/login/mfa");
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "654321" } });
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("shows a wrong code, clears the field and lets them try again", async () => {
    api.verify.mockRejectedValueOnce(failure(400, "That code didn't work."));
    api.verify.mockResolvedValue({});
    renderAt(<TwoStepChallengePage />, at);
    const field = screen.getByLabelText("Code") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "000000" } });
    expect((await screen.findByRole("alert")).textContent).toBe("That code didn't work.");
    await waitFor(() => expect(field.value).toBe(""));
    expect(screen.queryByTestId("where")).toBeNull();
    fireEvent.change(field, { target: { value: "111111" } });
    await waitFor(() => expect(api.verify).toHaveBeenCalledTimes(2));
  });

  it("says how long to wait when locked", async () => {
    api.verify.mockRejectedValue(failure(429, "Too many wrong codes. Try again in 15 minutes."));
    renderAt(<TwoStepChallengePage />, at);
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "000000" } });
    expect((await screen.findByRole("alert")).textContent).toBe("Too many wrong codes. Try again in 15 minutes.");
  });

  it("when the sign-in has expired, sends them to the login page with the message and the redirect", async () => {
    api.verify.mockRejectedValue(failure(401, "Sign in again."));
    renderAt(<TwoStepChallengePage />, at);
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "123456" } });
    expect((await screen.findByTestId("where")).textContent).toBe("/login?redirect=%2Fs%2Fnotes");
    expect(await screen.findByText("Sign in again.")).toBeTruthy();
  });

  it("switches to a recovery code: a text field, no auto-send, a Sign In button", async () => {
    api.verify.mockResolvedValue({});
    renderAt(<TwoStepChallengePage />, at);
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    const field = screen.getByLabelText("Recovery code") as HTMLInputElement;
    expect(field.getAttribute("inputmode")).toBe("text");
    fireEvent.change(field, { target: { value: "ABCDE-FGH23" } });
    expect(api.verify).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith("ABCDE-FGH23"));
    expect((await screen.findByTestId("where")).textContent).toBe("/s/notes");
  });

  it("can go back to the app code", () => {
    renderAt(<TwoStepChallengePage />, at);
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    fireEvent.click(screen.getByRole("button", { name: "Use an app code" }));
    expect(screen.getByLabelText("Code")).toBeTruthy();
  });
});
