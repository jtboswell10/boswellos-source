// BoswellOS connectors (AGPL-3.0). Writes the change feed.
//
// The promise to callers: record() returns at once, never throws, and never
// waits for the database. Changes are queued in memory and written in one
// batched INSERT a moment later (so a bulk import is a few statements, not
// thousands). If the database is unreachable the batch is dropped and logged,
// at most once a minute; a user's save is never affected.
import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleInit,
} from '@nestjs/common';
import { setPageEditSink } from './change-sink';
import { ChangeStore, StoredChange } from './changes.store';
import {
  COALESCE_MS,
  ChangeInput,
  MAX_DETAIL_CHARS,
  MAX_TITLE_CHARS,
  PageEditInput,
  RETENTION_DAYS,
  UUID_RE,
  isChangeKind,
} from './changes.types';

const FLUSH_DELAY_MS = 50;
const MAX_QUEUED = 20_000;
const BOT_CACHE_MS = 60_000;
const BOT_RECHECK_MS = 5_000;
const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 5000;
const PRUNE_MAX_BATCHES = 20;
const LOG_EVERY_MS = 60_000;
/** The coalescing map never holds more than this many page/actor pairs. */
export const MAX_EDIT_KEYS = 5000;

@Injectable()
export class ChangeLogService
  implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger('BoswellChanges');
  private queue: StoredChange[] = [];
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly lastEdit = new Map<string, number>();
  private bots: { at: number; ids: Set<string> } | null = null;
  private lastPrune = 0;
  private lastLogAt = 0;
  private startupPrune: NodeJS.Timeout | null = null;

  /** Tests replace these. */
  now: () => number = () => Date.now();
  flushDelayMs = FLUSH_DELAY_MS;

  constructor(private readonly store: ChangeStore) {}

  onModuleInit() {
    setPageEditSink(this);
  }

  onApplicationBootstrap() {
    // First prune a couple of minutes after start, off the boot path.
    this.startupPrune = setTimeout(() => void this.maybePrune(), 120_000);
    this.startupPrune.unref?.();
  }

  async beforeApplicationShutdown() {
    setPageEditSink(null);
    if (this.startupPrune) clearTimeout(this.startupPrune);
    await this.flush();
  }

  // ---------------------------------------------------------------- recording

  /** Queue one change. Returns at once. Never throws. */
  record(input: ChangeInput): void {
    this.recordMany([input]);
  }

  /** Queue many changes (a bulk import). Returns at once. Never throws. */
  recordMany(inputs: ChangeInput[]): void {
    try {
      const at = new Date(this.now());
      for (const i of inputs) {
        const row = this.toStored(i, at);
        if (!row) continue;
        if (this.queue.length >= MAX_QUEUED) {
          this.logDropped(`change queue full (${MAX_QUEUED}); dropping changes until the database catches up`);
          break;
        }
        this.queue.push(row);
      }
      if (this.queue.length && !this.timer) this.schedule();
    } catch (err) {
      this.logDropped(`could not queue a change: ${(err as Error)?.message}`);
    }
  }

  /**
   * A text edit of a page. At most one page.updated per page per actor per
   * five minutes: the rest are skipped, not queued.
   */
  recordPageEdit(input: PageEditInput): void {
    try {
      const nowMs = this.now();
      const key = `${input.pageId}|${input.actorId ?? '-'}`;
      const last = this.lastEdit.get(key);
      if (last !== undefined && nowMs - last < COALESCE_MS) return;
      // Re-insert so the map stays in time order, oldest first; then drop what
      // is outside the window and cap the size (MAX_EDIT_KEYS).
      this.lastEdit.delete(key);
      this.lastEdit.set(key, nowMs);
      for (const [k, t] of this.lastEdit) {
        if (nowMs - t < COALESCE_MS && this.lastEdit.size <= MAX_EDIT_KEYS) break;
        this.lastEdit.delete(k);
      }
      this.record({
        workspaceId: input.workspaceId,
        spaceId: input.spaceId,
        kind: 'page.updated',
        pageId: input.pageId,
        actorId: input.actorId ?? null,
        actorIsBot: input.actorIsBot,
        title: input.title ?? null,
      });
    } catch {
      // never throws
    }
  }

  /**
   * For hooks that know only a page id (the request interceptor): looks the
   * page up in the background, then records. Never throws, never awaited.
   */
  recordForPage(
    kind: ChangeInput['kind'],
    pageRef: string,
    workspaceId: string,
    actorId: string | null,
    detail?: Record<string, unknown> | null,
    opts?: { coalesce?: boolean; actorIsBot?: boolean },
  ): void {
    void (async () => {
      try {
        const [page] = await this.store.pageBriefs([pageRef]);
        if (!page || page.workspaceId !== workspaceId) return;
        if (opts?.coalesce) {
          this.recordPageEdit({
            workspaceId,
            spaceId: page.spaceId,
            pageId: page.id,
            title: page.title,
            actorId,
            actorIsBot: opts.actorIsBot,
          });
          return;
        }
        this.record({
          workspaceId,
          spaceId: page.spaceId,
          kind,
          pageId: page.id,
          actorId,
          actorIsBot: opts?.actorIsBot,
          title: page.title,
          detail: detail ?? null,
        });
      } catch (err) {
        this.logDropped(`could not record ${kind}: ${(err as Error)?.message}`);
      }
    })();
  }

  private toStored(i: ChangeInput, fallbackAt: Date): StoredChange | null {
    if (!i || !isChangeKind(i.kind)) return null;
    if (!UUID_RE.test(i.workspaceId ?? '') || !UUID_RE.test(i.spaceId ?? '') || !UUID_RE.test(i.pageId ?? '')) return null;
    let detailJson: string | null = null;
    if (i.detail && typeof i.detail === 'object') {
      detailJson = JSON.stringify(i.detail);
      if (detailJson.length > MAX_DETAIL_CHARS) detailJson = JSON.stringify({ truncated: true });
    }
    return {
      at: i.at ?? fallbackAt,
      workspaceId: i.workspaceId,
      spaceId: i.spaceId,
      kind: i.kind,
      pageId: i.pageId,
      rowId: i.rowId && UUID_RE.test(i.rowId) ? i.rowId : null,
      actorId: i.actorId && UUID_RE.test(i.actorId) ? i.actorId : null,
      actorIsBot: i.actorIsBot === true,
      title: typeof i.title === 'string' ? i.title.slice(0, MAX_TITLE_CHARS) : null,
      detailJson,
      lookupBot: i.actorIsBot === undefined,
    };
  }

  // ------------------------------------------------------------------ writing

  private schedule() {
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushDelayMs);
    this.timer.unref?.();
  }

  /** Writes everything queued. Never rejects. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(() => this.writeQueued()).catch(() => undefined);
    return this.chain;
  }

  private async writeQueued() {
    if (!this.queue.length) return;
    const batch = this.queue;
    this.queue = [];
    try {
      const wanted = batch.filter((r) => r.lookupBot && r.actorId).map((r) => r.actorId!);
      const bots = wanted.length ? await this.botIds(wanted) : new Set<string>();
      for (const r of batch) {
        if (r.lookupBot) {
          r.actorIsBot = !!r.actorId && bots.has(r.actorId);
          delete r.lookupBot;
        }
      }
      await this.store.insertMany(batch);
    } catch (err) {
      this.logDropped(`could not write ${batch.length} change(s): ${(err as Error)?.message}`);
    }
    await this.maybePrune();
  }

  /**
   * Users that own a live API key. Cached for a minute, but an actor missing
   * from a cache older than BOT_RECHECK_MS makes it refresh: a bot created a
   * moment ago must not be recorded as a person.
   */
  private async botIds(actors: string[]): Promise<Set<string>> {
    const t = this.now();
    if (this.bots) {
      const age = t - this.bots.at;
      const unknown = actors.some((a) => !this.bots!.ids.has(a));
      if (age < BOT_CACHE_MS && !(unknown && age >= BOT_RECHECK_MS)) return this.bots.ids;
    }
    try {
      this.bots = { at: t, ids: new Set(await this.store.botUserIds()) };
    } catch {
      // keep the old answer, or none
      this.bots = { at: t, ids: this.bots?.ids ?? new Set() };
    }
    return this.bots.ids;
  }

  // -------------------------------------------------------------------- prune

  /** Rows older than 90 days, at most once a day. Never throws. */
  async maybePrune(): Promise<number> {
    const t = this.now();
    if (this.lastPrune && t - this.lastPrune < PRUNE_EVERY_MS) return 0;
    this.lastPrune = t;
    let total = 0;
    try {
      const cutoff = new Date(t - RETENTION_DAYS * 24 * 60 * 60 * 1000);
      for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
        const n = await this.store.pruneBefore(cutoff, PRUNE_BATCH);
        total += n;
        if (n < PRUNE_BATCH) break;
      }
      if (total) this.logger.log(`pruned ${total} change(s) older than ${RETENTION_DAYS} days`);
    } catch (err) {
      this.logDropped(`prune failed: ${(err as Error)?.message}`);
    }
    return total;
  }

  private logDropped(message: string) {
    const t = Date.now();
    if (t - this.lastLogAt < LOG_EVERY_MS) return;
    this.lastLogAt = t;
    this.logger.error(message);
  }
}
