// BoswellOS two-step sign-in (AGPL-3.0).
// One function per /api/two-step route. Nothing here stores a password, code or key.
import api from "@/lib/api-client";

export interface TwoStepStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res: any = await api.post(url, body ?? {});
  return res.data as T;
}

export const twoStepApi = {
  status: () => post<TwoStepStatus>("/two-step/status"),
  start: (password: string) => post<{ secret: string; uri: string }>("/two-step/start", { password }),
  enable: (code: string) => post<{ recoveryCodes: string[] }>("/two-step/enable", { code }),
  newCodes: (password: string, code: string) =>
    post<{ recoveryCodes: string[] }>("/two-step/recovery-codes", { password, code }),
  disable: (password: string, code: string) => post<unknown>("/two-step/disable", { password, code }),
  verify: (code: string) => post<unknown>("/two-step/verify", { code }),
};

export type FailureKind = "wrongCode" | "wrongPassword" | "locked" | "signInAgain" | "other";

/** What went wrong, from the server's status and words. */
export function failureOf(err: any): { kind: FailureKind; message: string } {
  const status: number | undefined = err?.response?.status;
  const raw = err?.response?.data?.message;
  const message = typeof raw === "string" ? raw : Array.isArray(raw) ? String(raw[0] ?? "") : "";
  if (status === 429) return { kind: "locked", message };
  if (status === 401) return { kind: "signInAgain", message };
  if (status === 400 && /password/i.test(message)) return { kind: "wrongPassword", message };
  if (status === 400 && /code/i.test(message)) return { kind: "wrongCode", message };
  return { kind: "other", message };
}

/** Recovery codes as a text file: one per line. */
export function recoveryCodesText(codes: string[]): string {
  return `BoswellOS recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`;
}
