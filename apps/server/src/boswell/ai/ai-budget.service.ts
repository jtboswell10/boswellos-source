// BoswellOS AI panel (AGPL-3.0). Spend recording and monthly caps.
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { AiDB } from './ai.types';
import {
  AI_MODELS,
  costUsd,
  DEFAULT_ORG_MONTHLY_CAP_USD,
  DEFAULT_USER_MONTHLY_CAP_USD,
  TokenUsage,
} from './ai-pricing.config';
import { budgetWindow, BudgetWindow } from './budget-window';

export class AiCapReachedError extends Error {
  constructor(
    readonly scope: 'user' | 'org',
    readonly spentUsd: number,
    readonly capUsd: number,
    readonly resetsAt: Date,
  ) {
    super(
      scope === 'user'
        ? `You've used your AI allowance for this month (${usd(spentUsd)} of ${usd(capUsd)}). It resets ${formatReset(resetsAt)}.`
        : `The family's AI budget for this month is used up (${usd(spentUsd)} of ${usd(capUsd)}). AI is paused until ${formatReset(resetsAt)}.`,
    );
  }
}

export function usd(n: number): string {
  return n > 0 && n < 0.01 ? 'under $0.01' : `$${n.toFixed(2)}`;
}

export function formatReset(d: Date): string {
  return (
    d.toLocaleString('en-US', {
      timeZone: 'America/Chicago',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' Central'
  );
}

export interface AiSettings {
  orgMonthlyCapUsd: number;
  defaultUserCapUsd: number;
}

@Injectable()
export class AiBudgetService {
  private readonly db: AiDB;

  constructor(@InjectKysely() db: KyselyDB) {
    this.db = db as unknown as AiDB;
  }

  async getSettings(workspaceId: string): Promise<AiSettings> {
    const row = await this.db
      .selectFrom('boswellAiSettings')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
    return {
      orgMonthlyCapUsd: row ? Number(row.orgMonthlyCapUsd) : DEFAULT_ORG_MONTHLY_CAP_USD,
      defaultUserCapUsd: row
        ? Number(row.defaultUserCapUsd)
        : DEFAULT_USER_MONTHLY_CAP_USD,
    };
  }

  async updateSettings(workspaceId: string, patch: Partial<AiSettings>) {
    const current = await this.getSettings(workspaceId);
    const next = { ...current, ...patch };
    await this.db
      .insertInto('boswellAiSettings')
      .values({
        workspaceId,
        orgMonthlyCapUsd: next.orgMonthlyCapUsd,
        defaultUserCapUsd: next.defaultUserCapUsd,
      })
      .onConflict((oc) =>
        oc.column('workspaceId').doUpdateSet({
          orgMonthlyCapUsd: next.orgMonthlyCapUsd,
          defaultUserCapUsd: next.defaultUserCapUsd,
          updatedAt: new Date(),
        }),
      )
      .execute();
    return next;
  }

  async getUserCapOverrides(workspaceId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .selectFrom('boswellAiUserCaps')
      .select(['userId', 'monthlyCapUsd'])
      .where('workspaceId', '=', workspaceId)
      .execute();
    return new Map(rows.map((r) => [r.userId, Number(r.monthlyCapUsd)]));
  }

  /** null clears the override so the default applies again. */
  async setUserCap(workspaceId: string, userId: string, capUsd: number | null) {
    const member = await this.db
      .selectFrom('users')
      .select('id')
      .where('id', '=', userId)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
    if (!member) throw new NotFoundException('User not found');
    if (capUsd === null) {
      await this.db
        .deleteFrom('boswellAiUserCaps')
        .where('workspaceId', '=', workspaceId)
        .where('userId', '=', userId)
        .execute();
      return;
    }
    await this.db
      .insertInto('boswellAiUserCaps')
      .values({ workspaceId, userId, monthlyCapUsd: capUsd })
      .onConflict((oc) =>
        oc
          .columns(['workspaceId', 'userId'])
          .doUpdateSet({ monthlyCapUsd: capUsd, updatedAt: new Date() }),
      )
      .execute();
  }

  async userCap(workspaceId: string, userId: string): Promise<number> {
    const row = await this.db
      .selectFrom('boswellAiUserCaps')
      .select('monthlyCapUsd')
      .where('workspaceId', '=', workspaceId)
      .where('userId', '=', userId)
      .executeTakeFirst();
    if (row) return Number(row.monthlyCapUsd);
    return (await this.getSettings(workspaceId)).defaultUserCapUsd;
  }

  async spent(
    workspaceId: string,
    window: BudgetWindow,
    userId?: string,
  ): Promise<number> {
    const row = await this.db
      .selectFrom('boswellAiUsage')
      .select(sql<string>`coalesce(sum(cost_usd), 0)`.as('total'))
      .where('workspaceId', '=', workspaceId)
      .where('createdAt', '>=', window.start)
      .where('createdAt', '<', window.end)
      .$if(Boolean(userId), (qb) => qb.where('userId', '=', userId))
      .executeTakeFirst();
    return Number(row?.total ?? 0);
  }

  /** Throws AiCapReachedError when the user or the whole family is at the cap. */
  async assertCanSpend(workspaceId: string, userId: string, now = new Date()) {
    const window = budgetWindow(now);
    const settings = await this.getSettings(workspaceId);
    const orgSpent = await this.spent(workspaceId, window);
    if (orgSpent >= settings.orgMonthlyCapUsd) {
      throw new AiCapReachedError('org', orgSpent, settings.orgMonthlyCapUsd, window.end);
    }
    const cap = await this.userCap(workspaceId, userId);
    const userSpent = await this.spent(workspaceId, window, userId);
    if (userSpent >= cap) {
      throw new AiCapReachedError('user', userSpent, cap, window.end);
    }
  }

  async myUsage(workspaceId: string, userId: string) {
    const window = budgetWindow();
    const [spentUsd, capUsd] = await Promise.all([
      this.spent(workspaceId, window, userId),
      this.userCap(workspaceId, userId),
    ]);
    return { spentUsd, capUsd, resetsAt: window.end.toISOString() };
  }

  async record(args: {
    workspaceId: string;
    userId: string;
    chatId: string | null;
    model: string;
    usage: TokenUsage;
  }): Promise<number> {
    const cost = costUsd(args.model, args.usage);
    await this.db
      .insertInto('boswellAiUsage')
      .values({
        workspaceId: args.workspaceId,
        userId: args.userId,
        chatId: args.chatId,
        model: args.model,
        inputTokens: args.usage.inputTokens,
        outputTokens: args.usage.outputTokens,
        cacheReadTokens: args.usage.cacheReadTokens ?? 0,
        cacheWriteTokens: args.usage.cacheWriteTokens ?? 0,
        costUsd: cost,
      })
      .execute();
    return cost;
  }

  /** Admin report: per person this month and last month, caps, model mix. */
  async report(workspaceId: string, now = new Date()) {
    const current = budgetWindow(now, 0);
    const previous = budgetWindow(now, -1);
    const settings = await this.getSettings(workspaceId);
    const overrides = await this.getUserCapOverrides(workspaceId);

    const users = await this.db
      .selectFrom('users')
      .select(['id', 'name', 'email', 'role', 'avatarUrl'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .orderBy('name')
      .execute();

    const sums = async (w: BudgetWindow) =>
      this.db
        .selectFrom('boswellAiUsage')
        .select([
          'userId',
          'model',
          sql<string>`sum(cost_usd)`.as('cost'),
          sql<string>`count(*)`.as('calls'),
          sql<string>`sum(input_tokens + cache_read_tokens + cache_write_tokens)`.as('inputTokens'),
          sql<string>`sum(output_tokens)`.as('outputTokens'),
        ])
        .where('workspaceId', '=', workspaceId)
        .where('createdAt', '>=', w.start)
        .where('createdAt', '<', w.end)
        .groupBy(['userId', 'model'])
        .execute();

    const [cur, prev] = await Promise.all([sums(current), sums(previous)]);

    const perUser = (rows: typeof cur, userId: string) => {
      const mine = rows.filter((r) => r.userId === userId);
      return {
        costUsd: round(mine.reduce((a, r) => a + Number(r.cost), 0)),
        calls: mine.reduce((a, r) => a + Number(r.calls), 0),
        inputTokens: mine.reduce((a, r) => a + Number(r.inputTokens), 0),
        outputTokens: mine.reduce((a, r) => a + Number(r.outputTokens), 0),
        byModel: Object.fromEntries(
          mine.map((r) => [r.model, { costUsd: round(Number(r.cost)), calls: Number(r.calls) }]),
        ),
      };
    };

    const modelMix = (rows: typeof cur) => {
      const out: Record<string, { label: string; costUsd: number; calls: number }> = {};
      for (const r of rows) {
        const label =
          Object.values(AI_MODELS).find((m) => m.id === r.model)?.label ?? r.model;
        out[r.model] ??= { label, costUsd: 0, calls: 0 };
        out[r.model].costUsd = round(out[r.model].costUsd + Number(r.cost));
        out[r.model].calls += Number(r.calls);
      }
      return out;
    };

    const people = users.map((u) => ({
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      avatarUrl: u.avatarUrl,
      capUsd: overrides.get(u.id) ?? settings.defaultUserCapUsd,
      capIsCustom: overrides.has(u.id),
      thisMonth: perUser(cur, u.id),
      lastMonth: perUser(prev, u.id),
    }));

    const total = (rows: typeof cur) => round(rows.reduce((a, r) => a + Number(r.cost), 0));

    return {
      settings,
      thisMonth: {
        label: current.label,
        start: current.start.toISOString(),
        resetsAt: current.end.toISOString(),
        totalUsd: total(cur),
        modelMix: modelMix(cur),
      },
      lastMonth: {
        label: previous.label,
        start: previous.start.toISOString(),
        totalUsd: total(prev),
        modelMix: modelMix(prev),
      },
      people,
    };
  }
}

function round(n: number) {
  return Math.round(n * 1e6) / 1e6;
}
