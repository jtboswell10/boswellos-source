// BoswellOS page sharing (AGPL-3.0).
import { describe, expect, it } from "vitest";
import { isGuestPath } from "./guest-routes";

describe("which paths run without member code", () => {
  it("takes /guest and below, and nothing that only looks similar", () => {
    expect(isGuestPath("/guest/abc")).toBe(true);
    expect(isGuestPath("/guest/abc/key")).toBe(true);
    expect(isGuestPath("/guest")).toBe(true);
    expect(isGuestPath("/guests")).toBe(false);
    expect(isGuestPath("/s/guest/p/x")).toBe(false);
    expect(isGuestPath("/share/guest")).toBe(false);
  });
});
