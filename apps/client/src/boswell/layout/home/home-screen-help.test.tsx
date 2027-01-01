// BoswellOS layout (AGPL-3.0).
import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HomeScreenHelp, phoneKind } from "./home-screen-help";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36";
const TABLET = "Mozilla/5.0 (Linux; Android 15; SM-X910) Chrome/131.0 Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36";

let standalone = false;
beforeEach(() => {
  standalone = false;
  localStorage.clear();
  window.matchMedia = ((media: string) => ({
    media,
    matches: standalone && media.includes("standalone"),
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as any;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (agent: string) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
  return render(
    <MantineProvider env="test">
      <HomeScreenHelp />
    </MantineProvider>,
  );
};
const heading = () => screen.queryByRole("heading");

it("knows phones from tablets and computers", () => {
  expect([IPHONE, ANDROID, TABLET, DESKTOP].map(phoneKind)).toEqual(["iphone", "android", null, null]);
});

it("stays away on a computer and when already installed", () => {
  show(DESKTOP);
  expect(heading()).toBeNull();
  cleanup();
  standalone = true;
  show(IPHONE);
  expect(heading()).toBeNull();
});

it("gives iPhone steps and stays dismissed", () => {
  show(IPHONE);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Hide this tip" }));
  expect(heading()).toBeNull();
  cleanup();
  show(IPHONE);
  expect(heading()).toBeNull();
});

it("offers the browser's own install prompt when there is one", () => {
  show(ANDROID);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  const prompt = vi.fn().mockResolvedValue(undefined);
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  act(() => void window.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Add to home screen" }));
  expect(prompt).toHaveBeenCalledOnce();
  expect(heading()).toBeNull();
});
