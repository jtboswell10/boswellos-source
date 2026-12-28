// BoswellOS page sharing (AGPL-3.0).
import { GuestRole } from './guest.constants';

/** What the guard attaches to a request after the live database check. */
export interface GuestContext {
  grantId: string;
  sessionId: string;
  role: GuestRole;
  email: string;
  name: string | null;
  workspaceId: string;
  pageId: string;
  spaceId: string;
}

/** A grant row as the staff routes need it. */
export interface GrantRow {
  id: string;
  workspaceId: string;
  pageId: string;
  email: string;
  name: string | null;
  role: GuestRole;
  linkVersion: number;
  createdBy: string | null;
  createdAt: Date;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  invitedByName: string | null;
}

/** Whether the page behind a grant is still shareable, as one live read. */
export interface LiveGrantRow extends GrantRow {
  spaceId: string;
  pageTitle: string | null;
}
