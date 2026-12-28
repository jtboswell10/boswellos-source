// BoswellOS two-step sign-in (AGPL-3.0).
// All SQL. Values are bound parameters. Raw SQL uses column names; the Kysely
// camel-case plugin turns result keys into camelCase.
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { executeTx } from '@docmost/db/utils';

export interface StateRow {
  lastUsedStep: number | null;
  failedAttempts: number;
  windowStartedAt: Date | null;
  lockedUntil: Date | null;
}

export interface MfaRow {
  secret: string | null;
  isEnabled: boolean;
  backupCodes: string[];
}

/** What the service may do inside one transaction. */
export interface TwoStepTx {
  /** Makes the row if missing, then locks it (FOR UPDATE). Always called first. */
  lockState(userId: string): Promise<StateRow>;
  saveState(userId: string, state: StateRow): Promise<void>;
  /** Locks the user_mfa row (FOR UPDATE), or null if there is none. */
  lockMfa(userId: string): Promise<MfaRow | null>;
  setBackupCodes(userId: string, hashes: string[]): Promise<void>;
  /** New pending secret. False if two-step is already on (nothing changed). */
  startPending(userId: string, workspaceId: string, encryptedSecret: string): Promise<boolean>;
  activate(userId: string, hashes: string[]): Promise<void>;
  remove(userId: string): Promise<void>;
}

export interface TwoStepStore {
  transaction<T>(fn: (tx: TwoStepTx) => Promise<T>): Promise<T>;
  /** No lock: for the status line and the sign-in check. */
  readMfa(userId: string): Promise<MfaRow | null>;
}

const toDate = (v: unknown): Date | null => (v ? new Date(v as any) : null);

export class SqlTwoStepTx implements TwoStepTx {
  constructor(private readonly trx: KyselyTransaction) {}

  async lockState(userId: string): Promise<StateRow> {
    await sql`
      INSERT INTO boswell_two_step (user_id) VALUES (${userId})
      ON CONFLICT (user_id) DO NOTHING
    `.execute(this.trx);
    const { rows } = await sql<any>`
      SELECT last_used_step, failed_attempts, window_started_at, locked_until
        FROM boswell_two_step WHERE user_id = ${userId} FOR UPDATE
    `.execute(this.trx);
    const r = rows[0];
    return {
      lastUsedStep: r.lastUsedStep === null || r.lastUsedStep === undefined ? null : Number(r.lastUsedStep),
      failedAttempts: Number(r.failedAttempts ?? 0),
      windowStartedAt: toDate(r.windowStartedAt),
      lockedUntil: toDate(r.lockedUntil),
    };
  }

  async saveState(userId: string, s: StateRow): Promise<void> {
    await sql`
      UPDATE boswell_two_step
         SET last_used_step = ${s.lastUsedStep}, failed_attempts = ${s.failedAttempts},
             window_started_at = ${s.windowStartedAt}, locked_until = ${s.lockedUntil}
       WHERE user_id = ${userId}
    `.execute(this.trx);
  }

  async lockMfa(userId: string): Promise<MfaRow | null> {
    const { rows } = await sql<any>`
      SELECT secret, is_enabled, backup_codes FROM user_mfa WHERE user_id = ${userId} FOR UPDATE
    `.execute(this.trx);
    const r = rows[0];
    if (!r) return null;
    return { secret: r.secret ?? null, isEnabled: r.isEnabled === true, backupCodes: r.backupCodes ?? [] };
  }

  async setBackupCodes(userId: string, hashes: string[]): Promise<void> {
    await sql`
      UPDATE user_mfa SET backup_codes = ${toTextArray(hashes)}, updated_at = now() WHERE user_id = ${userId}
    `.execute(this.trx);
  }

  async startPending(userId: string, workspaceId: string, encryptedSecret: string): Promise<boolean> {
    const { rows } = await sql<any>`
      INSERT INTO user_mfa (user_id, workspace_id, method, secret, is_enabled, backup_codes)
      VALUES (${userId}, ${workspaceId}, 'totp', ${encryptedSecret}, false, NULL)
      ON CONFLICT (user_id) DO UPDATE
         SET secret = EXCLUDED.secret, is_enabled = false, backup_codes = NULL, updated_at = now()
       WHERE user_mfa.is_enabled IS NOT TRUE
      RETURNING id
    `.execute(this.trx);
    return rows.length > 0;
  }

  async activate(userId: string, hashes: string[]): Promise<void> {
    await sql`
      UPDATE user_mfa SET is_enabled = true, backup_codes = ${toTextArray(hashes)}, updated_at = now()
       WHERE user_id = ${userId}
    `.execute(this.trx);
  }

  async remove(userId: string): Promise<void> {
    await sql`DELETE FROM user_mfa WHERE user_id = ${userId}`.execute(this.trx);
  }
}

function toTextArray(values: string[]) {
  return sql`ARRAY[${sql.join(values)}]::text[]`;
}

@Injectable()
export class TwoStepRepo implements TwoStepStore {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  transaction<T>(fn: (tx: TwoStepTx) => Promise<T>): Promise<T> {
    return executeTx(this.db, (trx) => fn(new SqlTwoStepTx(trx)));
  }

  async readMfa(userId: string): Promise<MfaRow | null> {
    const { rows } = await sql<any>`
      SELECT secret, is_enabled, backup_codes FROM user_mfa WHERE user_id = ${userId}
    `.execute(this.db);
    const r = rows[0];
    if (!r) return null;
    return { secret: r.secret ?? null, isEnabled: r.isEnabled === true, backupCodes: r.backupCodes ?? [] };
  }
}
