// BoswellOS page sharing (AGPL-3.0).
// Staff side of page sharing: one function per /api/page-guests route.
// These are member calls, so they use the shared client.
import api from "@/lib/api-client";
import type { GuestRole } from "./guest-api";

export type { GuestRole };

export type ContactsStatus = "ready" | "needs_permission" | "off";

export interface PageGuest {
  id: string;
  email: string;
  name: string | null;
  role: GuestRole;
  createdAt: string;
  lastSeenAt: string | null;
  invitedBy: { name: string };
}

export interface GuestList {
  guests: PageGuest[];
  canShare: boolean;
  reason?: string;
  contacts: ContactsStatus;
}

export interface GuestContact {
  name: string;
  email?: string;
  phone?: string;
}

export interface AddGuestInput {
  pageId: string;
  contact: string;
  name?: string;
  role: GuestRole;
  sendEmail: boolean;
}

export interface AddGuestResult {
  guest: PageGuest;
  link: string;
  emailed: boolean;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res: any = await api.post(url, body);
  return res.data as T;
}

export const pageGuestsApi = {
  list: (pageId: string) => post<GuestList>("/page-guests/list", { pageId }),
  add: (input: AddGuestInput) => post<AddGuestResult>("/page-guests/add", input),
  update: (grantId: string, role: GuestRole) =>
    post<unknown>("/page-guests/update", { grantId, role }),
  remove: (grantId: string) => post<unknown>("/page-guests/remove", { grantId }),
  link: (grantId: string) => post<{ link: string }>("/page-guests/link", { grantId }),
  newLink: (grantId: string) =>
    post<{ link: string }>("/page-guests/new-link", { grantId }),
  resend: (grantId: string) => post<unknown>("/page-guests/resend", { grantId }),
  contacts: (query: string) =>
    post<{ contacts: GuestContact[]; status?: ContactsStatus }>(
      "/page-guests/contacts",
      { query },
    ),
};

/** The server's own words when it has some, otherwise ours. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const data = (err as any)?.response?.data;
  const message = data?.message;
  if (Array.isArray(message)) return message.join(" ");
  if (typeof message === "string" && message.trim()) return message;
  return fallback;
}

export type ContactKind = "email" | "phone" | null;

/** An email address, a cell number, or neither. */
export function contactKind(raw: string): ContactKind {
  const value = raw.trim();
  if (!value) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return "email";
  if (/^\+?[\d\s().-]{7,}$/.test(value) && value.replace(/\D/g, "").length >= 7) {
    return "phone";
  }
  return null;
}
