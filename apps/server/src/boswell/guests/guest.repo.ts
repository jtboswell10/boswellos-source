// BoswellOS page sharing (AGPL-3.0).
// All SQL for grants, codes, sessions and guest comments. Values are always
// bound parameters. Raw SQL uses table column names; the Kysely camel-case
// plugin turns result keys into camelCase.
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { executeTx } from '@docmost/db/utils';
import { CommentRepo } from '@docmost/db/repos/comment/comment.repo';
import {
  GUEST_CODES_PER_15_MIN,
  GUEST_CODES_PER_DAY,
  GUEST_CODE_MAX_ATTEMPTS,
  GUEST_WRONG_ATTEMPTS_PER_DAY,
  GuestRole,
} from './guest.constants';
import { GrantRow } from './guest.types';

const GRANT_COLUMNS = sql`
  g.id, g.workspace_id, g.page_id, g.email, g.name, g.role, g.link_version,
  g.created_by, g.created_at, g.last_seen_at, g.revoked_at,
  u.name AS invited_by_name
`;

export type IssueResult = 'ok' | 'rate_limited' | 'gone';

@Injectable()
export class GuestRepo {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly commentRepo: CommentRepo,
  ) {}

  // ---- grants -------------------------------------------------------------

  async findGrant(grantId: string, workspaceId: string): Promise<GrantRow | null> {
    const { rows } = await sql<any>`
      SELECT ${GRANT_COLUMNS}
        FROM boswell_guest_grants g
        LEFT JOIN users u ON u.id = g.created_by
       WHERE g.id = ${grantId} AND g.workspace_id = ${workspaceId} AND g.revoked_at IS NULL
    `.execute(this.db);
    return (rows[0] as GrantRow) ?? null;
  }

  async listLiveGrants(pageId: string, workspaceId: string): Promise<GrantRow[]> {
    const { rows } = await sql<any>`
      SELECT ${GRANT_COLUMNS}
        FROM boswell_guest_grants g
        LEFT JOIN users u ON u.id = g.created_by
       WHERE g.page_id = ${pageId} AND g.workspace_id = ${workspaceId} AND g.revoked_at IS NULL
       ORDER BY g.created_at ASC
    `.execute(this.db);
    return rows as GrantRow[];
  }

  /** One live grant per page and address: a second add updates the first. */
  async upsertGrant(a: {
    workspaceId: string;
    pageId: string;
    email: string;
    name: string | null;
    role: GuestRole;
    createdBy: string;
  }): Promise<GrantRow> {
    const { rows } = await sql<any>`
      INSERT INTO boswell_guest_grants (workspace_id, page_id, email, name, role, created_by)
      VALUES (${a.workspaceId}, ${a.pageId}, ${a.email}, ${a.name}, ${a.role}, ${a.createdBy})
      ON CONFLICT (page_id, email) WHERE revoked_at IS NULL
      DO UPDATE SET role = EXCLUDED.role,
                    name = COALESCE(EXCLUDED.name, boswell_guest_grants.name),
                    updated_at = now()
      RETURNING id
    `.execute(this.db);
    const grant = await this.findGrant(rows[0].id, a.workspaceId);
    return grant as GrantRow;
  }

  async updateRole(grantId: string, role: GuestRole): Promise<void> {
    await sql`
      UPDATE boswell_guest_grants SET role = ${role}, updated_at = now()
       WHERE id = ${grantId} AND revoked_at IS NULL
    `.execute(this.db);
  }

  /** Revokes the grant, its sessions and its unused codes in one step. */
  async revoke(grantId: string, revokedBy: string): Promise<void> {
    await executeTx(this.db, async (trx) => {
      await sql`
        UPDATE boswell_guest_grants SET revoked_at = now(), revoked_by = ${revokedBy}, updated_at = now()
         WHERE id = ${grantId} AND revoked_at IS NULL
      `.execute(trx);
      await this.killSessionsAndCodes(trx, grantId);
    });
  }

  /** "New link": the old key stops matching, every session and code dies. */
  async bumpLinkVersion(grantId: string): Promise<number | null> {
    return executeTx(this.db, async (trx) => {
      const { rows } = await sql<any>`
        UPDATE boswell_guest_grants SET link_version = link_version + 1, updated_at = now()
         WHERE id = ${grantId} AND revoked_at IS NULL
        RETURNING link_version
      `.execute(trx);
      if (!rows[0]) return null;
      await this.killSessionsAndCodes(trx, grantId);
      return Number(rows[0].linkVersion);
    });
  }

  private async killSessionsAndCodes(trx: any, grantId: string) {
    await sql`
      UPDATE boswell_guest_sessions SET revoked_at = now()
       WHERE grant_id = ${grantId} AND revoked_at IS NULL
    `.execute(trx);
    await sql`
      UPDATE boswell_guest_codes SET expires_at = LEAST(expires_at, now())
       WHERE grant_id = ${grantId} AND consumed_at IS NULL
    `.execute(trx);
  }

  async touchLastSeen(grantId: string): Promise<void> {
    await sql`
      UPDATE boswell_guest_grants SET last_seen_at = now()
       WHERE id = ${grantId}
         AND (last_seen_at IS NULL OR last_seen_at < now() - interval '5 minutes')
    `.execute(this.db);
  }

  // ---- codes --------------------------------------------------------------

  /**
   * Stores a new code and voids earlier ones. The grant row is locked first so
   * two requests cannot both pass the limits. Limits: 3 per 15 minutes and 10
   * per day per grant.
   */
  async issueCode(a: {
    grantId: string;
    codeId: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<IssueResult> {
    return executeTx(this.db, async (trx) => {
      const locked = await sql<any>`
        SELECT id FROM boswell_guest_grants
         WHERE id = ${a.grantId} AND revoked_at IS NULL FOR UPDATE
      `.execute(trx);
      if (!locked.rows[0]) return 'gone' as const;

      const { rows } = await sql<any>`
        SELECT
          COUNT(*) FILTER (WHERE created_at > now() - interval '15 minutes') AS recent,
          COUNT(*) AS today
          FROM boswell_guest_codes
         WHERE grant_id = ${a.grantId} AND created_at > now() - interval '1 day'
      `.execute(trx);
      if (
        Number(rows[0].recent) >= GUEST_CODES_PER_15_MIN ||
        Number(rows[0].today) >= GUEST_CODES_PER_DAY
      ) {
        return 'rate_limited' as const;
      }

      // Voided by expiry, not by consumed_at, so the wrong-attempt count stays honest.
      await sql`
        UPDATE boswell_guest_codes SET expires_at = LEAST(expires_at, now())
         WHERE grant_id = ${a.grantId} AND consumed_at IS NULL
      `.execute(trx);
      await sql`
        INSERT INTO boswell_guest_codes (id, grant_id, code_hash, expires_at)
        VALUES (${a.codeId}, ${a.grantId}, ${a.codeHash}, ${a.expiresAt})
      `.execute(trx);
      return 'ok' as const;
    });
  }

  /** Wrong tries in the last day, from the codes table. A used code spent one try on the right answer. */
  async wrongAttemptsToday(grantId: string): Promise<number> {
    const { rows } = await sql<any>`
      SELECT COALESCE(SUM(attempts - CASE WHEN consumed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS wrong
        FROM boswell_guest_codes
       WHERE grant_id = ${grantId} AND created_at > now() - interval '1 day'
    `.execute(this.db);
    return Number(rows[0]?.wrong ?? 0);
  }

  /**
   * Counts one try against the newest live code. A single conditional UPDATE:
   * the row is returned only if it was still unused, unexpired and under the
   * limit at the moment of the update, so parallel guesses cannot exceed it.
   */
  async countAttempt(grantId: string): Promise<{ id: string; codeHash: string } | null> {
    const { rows } = await sql<any>`
      UPDATE boswell_guest_codes SET attempts = attempts + 1
       WHERE id = (
               SELECT id FROM boswell_guest_codes
                WHERE grant_id = ${grantId} AND consumed_at IS NULL
                  AND expires_at > now() AND attempts < ${GUEST_CODE_MAX_ATTEMPTS}
                ORDER BY created_at DESC LIMIT 1)
         AND consumed_at IS NULL AND expires_at > now() AND attempts < ${GUEST_CODE_MAX_ATTEMPTS}
      RETURNING id, code_hash
    `.execute(this.db);
    const r = rows[0];
    return r ? { id: r.id, codeHash: r.codeHash } : null;
  }

  /** Marks the code used and opens the session, together or not at all. */
  async consumeCodeAndCreateSession(a: {
    grantId: string;
    linkVersion: number;
    codeId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<boolean> {
    return executeTx(this.db, async (trx) => {
      // Waits for a removal or "New link" in progress, then sees its result.
      const grant = await sql<any>`
        SELECT id FROM boswell_guest_grants
         WHERE id = ${a.grantId} AND revoked_at IS NULL AND link_version = ${a.linkVersion}
           FOR UPDATE
      `.execute(trx);
      if (!grant.rows[0]) return false;
      const used = await sql<any>`
        UPDATE boswell_guest_codes SET consumed_at = now()
         WHERE id = ${a.codeId} AND grant_id = ${a.grantId}
           AND consumed_at IS NULL AND expires_at > now()
        RETURNING id
      `.execute(trx);
      if (!used.rows[0]) return false;
      await sql`
        INSERT INTO boswell_guest_sessions (grant_id, token_hash, expires_at)
        VALUES (${a.grantId}, ${a.tokenHash}, ${a.expiresAt})
      `.execute(trx);
      await sql`
        UPDATE boswell_guest_grants SET last_seen_at = now() WHERE id = ${a.grantId}
      `.execute(trx);
      return true;
    });
  }

  async revokeSession(sessionId: string): Promise<void> {
    await sql`
      UPDATE boswell_guest_sessions SET revoked_at = now()
       WHERE id = ${sessionId} AND revoked_at IS NULL
    `.execute(this.db);
  }

  // ---- files --------------------------------------------------------------

  /** Files uploaded to this page, by id. Chat and template files never qualify. */
  async pageAttachments(pageId: string, workspaceId: string): Promise<Map<string, string>> {
    const { rows } = await sql<any>`
      SELECT id, file_name FROM attachments
       WHERE page_id = ${pageId} AND workspace_id = ${workspaceId}
         AND deleted_at IS NULL AND ai_chat_id IS NULL AND template_id IS NULL
    `.execute(this.db);
    return new Map(rows.map((r: any) => [r.id as string, r.fileName as string]));
  }

  // ---- comments -----------------------------------------------------------

  async listComments(pageId: string): Promise<any[]> {
    const { rows } = await sql<any>`
      SELECT c.id, c.content, c.selection, c.type, c.parent_comment_id, c.created_at,
             c.resolved_at, gc.guest_name, u.name AS user_name
        FROM comments c
        LEFT JOIN boswell_guest_comments gc ON gc.comment_id = c.id
        LEFT JOIN users u ON u.id = c.creator_id
       WHERE c.page_id = ${pageId} AND c.deleted_at IS NULL
       ORDER BY c.id ASC
       LIMIT 500
    `.execute(this.db);
    return rows;
  }

  async findComment(commentId: string): Promise<any | null> {
    const { rows } = await sql<any>`
      SELECT id, page_id, parent_comment_id FROM comments WHERE id = ${commentId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  /** The comment (no user) and its guest row, in one transaction. */
  async insertGuestComment(a: {
    workspaceId: string;
    spaceId: string;
    pageId: string;
    grantId: string;
    guestName: string;
    content: unknown;
    parentCommentId: string | null;
  }): Promise<any> {
    return executeTx(this.db, async (trx) => {
      const inserted = await this.commentRepo.insertComment(
        {
          pageId: a.pageId,
          content: a.content as any,
          selection: null,
          type: 'page',
          parentCommentId: a.parentCommentId,
          creatorId: null,
          workspaceId: a.workspaceId,
          spaceId: a.spaceId,
        },
        trx,
      );
      await sql`
        INSERT INTO boswell_guest_comments (comment_id, grant_id, guest_name)
        VALUES (${inserted.id}, ${a.grantId}, ${a.guestName})
      `.execute(trx);
      return inserted;
    });
  }

  async recentGuestComments(grantId: string, minutes: number): Promise<number> {
    const { rows } = await sql<any>`
      SELECT COUNT(*) AS n
        FROM boswell_guest_comments gc
        JOIN comments c ON c.id = gc.comment_id
       WHERE gc.grant_id = ${grantId}
         AND c.created_at > now() - make_interval(mins => ${minutes})
    `.execute(this.db);
    return Number(rows[0]?.n ?? 0);
  }

  /** Guest names for a list of comment ids; empty when the table is not there yet. */
  async guestNames(commentIds: string[]): Promise<Map<string, string>> {
    if (commentIds.length === 0) return new Map();
    const { rows } = await sql<any>`
      SELECT comment_id, guest_name FROM boswell_guest_comments
       WHERE comment_id IN (${sql.join(commentIds)})
    `.execute(this.db);
    return new Map(rows.map((r: any) => [r.commentId as string, r.guestName as string]));
  }
}
