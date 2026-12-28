// BoswellOS page sharing (AGPL-3.0).
// The one place that answers "is this guest still allowed in right now".
// It depends on the database and nothing else, so the collaboration server
// can use it without pulling in the rest of the app (and without cycles).
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { validate as isUuid } from 'uuid';
import { GuestContext, LiveGrantRow } from './guest.types';
import { GuestRole } from './guest.constants';

// The live conditions every guest request must meet, as SQL. The page must
// exist, not be in the trash, not be a database; the space must exist; and
// sharing must not be switched off for the workspace or the space.
const LIVE_PAGE_SQL = sql`
  p.deleted_at IS NULL
  AND p.is_base = false
  AND p.workspace_id = g.workspace_id
  AND s.deleted_at IS NULL
  AND COALESCE(w.settings -> 'sharing' ->> 'disabled', 'false') <> 'true'
  AND COALESCE(s.settings -> 'sharing' ->> 'disabled', 'false') <> 'true'
`;

// A live editor receives the whole stored document, so blocks a guest only sees
// as "Not shared with you" would still hand over their names and addresses.
// While a page holds any of these, an edit guest can comment but not edit.
const HOLDS_PRIVATE_BLOCKS_SQL = sql`
  COALESCE(p.content @? 'strict $.** ? (@.type == "microsoftFile" || @.type == "microsoftFolder" || @.type == "integrationCard" || @.type == "integrationMention" || @.type == "templatePlaceholder")', false)
`;

@Injectable()
export class GuestAccessService {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  /** A grant that is not revoked, on a page that may still be shared. */
  async findLiveGrant(grantId: string, workspaceId: string): Promise<LiveGrantRow | null> {
    if (!isUuid(grantId) || !isUuid(workspaceId)) return null;
    const { rows } = await sql<any>`
      SELECT g.id, g.workspace_id, g.page_id, g.email, g.name, g.role, g.link_version,
             g.created_by, g.created_at, g.last_seen_at, g.revoked_at,
             p.space_id, p.title AS page_title, u.name AS invited_by_name
        FROM boswell_guest_grants g
        JOIN pages p ON p.id = g.page_id
        JOIN spaces s ON s.id = p.space_id
        JOIN workspaces w ON w.id = g.workspace_id
        LEFT JOIN users u ON u.id = g.created_by
       WHERE g.id = ${grantId}
         AND g.workspace_id = ${workspaceId}
         AND g.revoked_at IS NULL
         AND ${LIVE_PAGE_SQL}
    `.execute(this.db);
    return (rows[0] as LiveGrantRow) ?? null;
  }

  /**
   * Session + grant + page, read fresh on every guest request. The session must
   * belong to the grant named in the URL, so one grant's session never opens
   * another grant.
   */
  async findLiveBySessionHash(
    grantId: string,
    workspaceId: string,
    tokenHash: string,
  ): Promise<GuestContext | null> {
    if (!isUuid(grantId) || !isUuid(workspaceId) || !tokenHash) return null;
    const { rows } = await sql<any>`
      SELECT ss.id AS session_id, g.id AS grant_id,
             CASE WHEN g.role = 'edit' AND (p.is_locked OR ${HOLDS_PRIVATE_BLOCKS_SQL}) THEN 'comment' ELSE g.role END AS role,
             g.email, g.name,
             g.workspace_id, g.page_id, p.space_id
        FROM boswell_guest_sessions ss
        JOIN boswell_guest_grants g ON g.id = ss.grant_id
        JOIN pages p ON p.id = g.page_id
        JOIN spaces s ON s.id = p.space_id
        JOIN workspaces w ON w.id = g.workspace_id
       WHERE ss.token_hash = ${tokenHash}
         AND ss.grant_id = ${grantId}
         AND g.id = ${grantId}
         AND ss.revoked_at IS NULL
         AND ss.expires_at > now()
         AND g.revoked_at IS NULL
         AND g.workspace_id = ${workspaceId}
         AND ${LIVE_PAGE_SQL}
    `.execute(this.db);
    const r = rows[0];
    if (!r) return null;
    return {
      sessionId: r.sessionId,
      grantId: r.grantId,
      role: r.role as GuestRole,
      email: r.email,
      name: r.name ?? null,
      workspaceId: r.workspaceId,
      pageId: r.pageId,
      spaceId: r.spaceId,
    };
  }

  /**
   * The collaboration server's check: the token's session and grant are live,
   * the grant names this page, its role is still edit, and the page can be
   * edited by guests (not locked, no private blocks).
   */
  async checkCollabGuest(t: {
    sessionId: string;
    grantId: string;
    pageId: string;
    workspaceId: string;
  }): Promise<{ name: string } | null> {
    if (![t.sessionId, t.grantId, t.pageId, t.workspaceId].every((v) => typeof v === 'string' && isUuid(v))) {
      return null;
    }
    const { rows } = await sql<any>`
      SELECT g.name, g.email
        FROM boswell_guest_sessions ss
        JOIN boswell_guest_grants g ON g.id = ss.grant_id
        JOIN pages p ON p.id = g.page_id
        JOIN spaces s ON s.id = p.space_id
        JOIN workspaces w ON w.id = g.workspace_id
       WHERE ss.id = ${t.sessionId}
         AND ss.grant_id = ${t.grantId}
         AND g.id = ${t.grantId}
         AND g.page_id = ${t.pageId}
         AND g.workspace_id = ${t.workspaceId}
         AND g.role = 'edit'
         AND p.is_locked = false
         AND NOT ${HOLDS_PRIVATE_BLOCKS_SQL}
         AND ss.revoked_at IS NULL
         AND ss.expires_at > now()
         AND g.revoked_at IS NULL
         AND ${LIVE_PAGE_SQL}
    `.execute(this.db);
    const r = rows[0];
    if (!r) return null;
    return { name: guestDisplayName(r.name, r.email) };
  }
}

/** The name shown beside a guest's words: their own, else the part of their address before the @. */
export function guestDisplayName(name: string | null | undefined, email: string): string {
  const n = (name ?? '').trim();
  if (n) return n;
  return (email.split('@')[0] || 'Guest').slice(0, 40);
}
