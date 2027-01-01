// BoswellOS page sharing (AGPL-3.0).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs } from "@/boswell/tables/test-support";
import { CodeGate, RESEND_WAIT_SECONDS } from "./code-gate";
import { GuestApiError } from "./guest-api";

const api = vi.hoisted(() => ({ sendCode: vi.fn(), verify: vi.fn() }));
vi.mock("./guest-api", async (orig) => {
  const actual = await orig<typeof import("./guest-api")>();
  return { ...actual, guestApi: { ...actual.guestApi, ...api } };
});
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));

const onSignedIn = vi.fn();
const onGone = vi.fn();

function mount() {
  return render(
    <MantineProvider env="test">
      <CodeGate
        grantId="g1"
        linkKey="key1"
        maskedEmail="a***@example.com"
        invitedBy="Alex"
        onSignedIn={onSignedIn}
        onGone={onGone}
      />
    </MantineProvider>,
  );
}

async function toCodeStep() {
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  return (await screen.findByLabelText("6-digit code")) as HTMLInputElement;
}

beforeEach(() => {
  installDomStubs();
  Object.values(api).forEach((f) => f.mockReset());
  onSignedIn.mockReset();
  onGone.mockReset();
  api.sendCode.mockResolvedValue({ sent: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the code screen", () => {
  it("says who shared it and where the code goes, before sending anything", () => {
    mount();
    expect(screen.getByText("Alex shared a page with you")).toBeTruthy();
    expect(screen.getByText("We'll send a 6-digit code to a***@example.com")).toBeTruthy();
    expect(api.sendCode).not.toHaveBeenCalled();
  });

  it("sends the code, then shows one numeric one-time-code field", async () => {
    mount();
    const field = await toCodeStep();
    expect(api.sendCode).toHaveBeenCalledWith("g1", "key1");
    expect(field.getAttribute("inputmode")).toBe("numeric");
    expect(field.getAttribute("autocomplete")).toBe("one-time-code");
  });

  it("signs in as soon as six digits are in, and takes a paste with spaces", async () => {
    api.verify.mockResolvedValue({ ok: true });
    mount();
    const field = await toCodeStep();
    fireEvent.change(field, { target: { value: "123 456" } });
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith("g1", "key1", "123456"));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
  });

  it("checks the code once when the button is pressed as the last digit lands", async () => {
    api.verify.mockReturnValue(new Promise(() => {}));
    mount();
    const field = await toCodeStep();
    fireEvent.change(field, { target: { value: "12345" } });
    act(() => {
      fireEvent.change(field, { target: { value: "123456" } });
      fireEvent.submit(field.closest("form")!);
    });
    expect(api.verify).toHaveBeenCalledTimes(1);
  });

  it("does not check the code again while the page opens", async () => {
    api.verify.mockResolvedValue({ ok: true });
    mount();
    const field = await toCodeStep();
    fireEvent.change(field, { target: { value: "123456" } });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    fireEvent.submit(field.closest("form")!);
    expect(api.verify).toHaveBeenCalledTimes(1);
  });

  it("does not try a short code", async () => {
    mount();
    const field = await toCodeStep();
    fireEvent.change(field, { target: { value: "12345" } });
    expect(api.verify).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Open the page" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    [new GuestApiError(400, "Invalid code"), "That code isn't right. Check it and try again."],
    [new GuestApiError(400, "Code expired"), "That code has expired. Send a new code."],
    [new GuestApiError(400, "Too many attempts"), "Too many tries. Wait a little, then send a new code."],
    [new GuestApiError(0, "network"), "Something went wrong. Check your connection and try again."],
  ])("explains a refused code plainly (%#)", async (error, text) => {
    api.verify.mockRejectedValue(error);
    mount();
    fireEvent.change(await toCodeStep(), { target: { value: "654321" } });
    expect(await screen.findByText(text)).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("shows the link-not-working message when the link is gone", async () => {
    api.verify.mockRejectedValue(new GuestApiError(404, ""));
    mount();
    fireEvent.change(await toCodeStep(), { target: { value: "654321" } });
    await waitFor(() => expect(onGone).toHaveBeenCalled());
  });

  it("makes you wait 60 seconds for a new code", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount();
    await toCodeStep();
    const again = () => screen.getByRole("button", { name: /Send a new code/ }) as HTMLButtonElement;
    expect(again().disabled).toBe(true);
    expect(again().textContent).toBe(`Send a new code in ${RESEND_WAIT_SECONDS} s`);
    await act(async () => vi.advanceTimersByTime(59_000));
    expect(again().disabled).toBe(true);
    await act(async () => vi.advanceTimersByTime(2_000));
    expect(again().disabled).toBe(false);
    expect(again().textContent).toBe("Send a new code");
    fireEvent.click(again());
    await waitFor(() => expect(api.sendCode).toHaveBeenCalledTimes(2));
    expect(again().disabled).toBe(true);
  });
});
