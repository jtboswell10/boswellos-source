// BoswellOS: append-only log of everything a bot (API key) wrote.
import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { sql } from 'kysely';

export interface BotWriteEntry {
  workspaceId: string;
  userId: string;
  userName: string | null;
  apiKeyId: string | null;
  route: string;
  outcome: 'ok' | 'refused';
  targetIds: Record<string, string | string[]>;
}

@Injectable()
export class BotWriteLogService {
  private readonly logger = new Logger('BoswellBotWriteLog');

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async record(entry: BotWriteEntry): Promise<void> {
    try {
      // The table is created by BoswellOS' own migration, outside the
      // generated upstream DB types, so we write it with raw SQL.
      await sql`
        insert into boswell_bot_writes
          (workspace_id, user_id, user_name, api_key_id, route, outcome, target_ids)
        values (
          ${entry.workspaceId}, ${entry.userId}, ${entry.userName},
          ${entry.apiKeyId}, ${entry.route}, ${entry.outcome},
          ${JSON.stringify(entry.targetIds)}::text::jsonb
        )
      `.execute(this.db);
    } catch (err: any) {
      this.logger.error(`Failed to record bot write: ${err?.message}`);
    }
  }
}
