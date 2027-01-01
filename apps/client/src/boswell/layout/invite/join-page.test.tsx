// BoswellOS layout (AGPL-3.0).
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import { InviteSignUpForm } from "@/features/auth/components/invite-sign-up-form";

const query = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/ee/components/sso-login.tsx", () => ({ default: () => null }));
vi.mock("@/features/auth/components/auth-layout.tsx", () => ({
  AuthLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/features/auth/hooks/use-auth", () => ({
  default: () => ({ invitationSignup: vi.fn(), isLoading: false }),
}));
vi.mock("@/features/auth/hooks/use-redirect-if-authenticated.ts", () => ({
  useRedirectIfAuthenticated: () => {},
}));
vi.mock("@/features/workspace/queries/workspace-query.ts", () => ({
  useGetInvitationQuery: () => query.value,
}));

beforeEach(() => installDomStubs());
afterEach(cleanup);

const invitation = { id: "i1", email: "ann@example.com", workspaceName: "Our Family" };

describe("the join page", () => {
  it("says who invited you and to what", () => {
    query.value = { data: { ...invitation, invitedByName: "Mary" } };
    renderWithApp(<InviteSignUpForm />);
    expect(screen.getByRole("heading", { name: "Mary invited you to Our Family" })).toBeTruthy();
    expect(screen.getByText(/^BoswellOS is a private place/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join" })).toBeTruthy();
  });

  it("still makes sense when the inviter's account is gone", () => {
    query.value = { data: { ...invitation, invitedByName: null } };
    renderWithApp(<InviteSignUpForm />);
    expect(screen.getByRole("heading", { name: "You're invited to Our Family" })).toBeTruthy();
  });

  it("says what to do about a link that no longer works", () => {
    query.value = { isError: true };
    renderWithApp(<InviteSignUpForm />);
    expect(screen.getByRole("alert").textContent).toContain(
      "Ask the person who invited you for a new one.",
    );
  });
});
