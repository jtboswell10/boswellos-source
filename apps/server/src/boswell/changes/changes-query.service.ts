// BoswellOS connectors (AGPL-3.0). Lists the change feed for one caller,
// showing only changes to pages that caller may view.
import { Injectable } from '@nestjs/common';
import { ChangeAccess } from './change-access.service';
import { ChangeStore } from './changes.store';
import { ChangeKind, ChangeRecord, cleanKinds } from './changes.types';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
/** How many database batches one call may scan to fill a page of results. */
const MAX_BATCHES = 6;

export interface ListChangesInput {
  /** Leave out for "the latest changes". */
  sinceSeq?: number;
  limit?: number;
  /** A space id or slug. */
  space?: string;
  pageId?: string;
  kinds?: unknown;
}

export interface ChangesPage {
  items: ChangeRecord[];
  /** Pass this as sinceSeq next time. Always at least the sinceSeq you sent. */
  nextSeq: number;
  /** True when more changes already exist beyond this page. */
  more: boolean;
}

@Injectable()
export class ChangesQueryService {
  constructor(
    private readonly store: ChangeStore,
    private readonly access: ChangeAccess,
  ) {}

  async list(user: { id: string; workspaceId: string }, input: ListChangesInput): Promise<ChangesPage> {
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1), MAX_LIMIT);
    const kinds: ChangeKind[] = cleanKinds(input.kinds);
    const spaceIds = await this.access.allowedSpaceIds(user.id);
    const since = input.sinceSeq !== undefined ? Math.max(0, Math.trunc(input.sinceSeq)) : undefined;
    const empty: ChangesPage = { items: [], nextSeq: since ?? 0, more: false };
    if (!spaceIds.length) return empty;

    const base = {
      workspaceId: user.workspaceId,
      spaceIds,
      space: input.space,
      pageId: input.pageId,
      kinds,
    };
    const batchSize = Math.min(500, limit * 3);
    const visibleOf = async (rows: ChangeRecord[]) =>
      this.access.viewablePageIds(
        user.id,
        rows.map((r) => ({ pageId: r.pageId, spaceId: r.spaceId })),
        spaceIds,
      );

    // No sinceSeq: the latest changes, shown oldest first.
    if (since === undefined) {
      const items: ChangeRecord[] = [];
      let before: number | undefined;
      let top = 0;
      for (let i = 0; i < MAX_BATCHES && items.length < limit; i++) {
        const rows = await this.store.list({ ...base, beforeSeq: before, order: 'desc', limit: batchSize });
        if (!rows.length) break;
        if (i === 0) top = rows[0].seq;
        const ok = await visibleOf(rows);
        for (const r of rows) {
          if (ok.has(r.pageId) && items.length < limit) items.push(r);
        }
        before = rows[rows.length - 1].seq;
        if (rows.length < batchSize) break;
      }
      items.reverse();
      return { items, nextSeq: top || (items.length ? items[items.length - 1].seq : 0), more: false };
    }

    const items: ChangeRecord[] = [];
    let cursor = since;
    let scannedTo = since;
    let more = false;
    outer: for (let i = 0; i < MAX_BATCHES; i++) {
      const rows = await this.store.list({ ...base, afterSeq: cursor, order: 'asc', limit: batchSize });
      if (!rows.length) break;
      const ok = await visibleOf(rows);
      for (const r of rows) {
        if (ok.has(r.pageId)) {
          if (items.length >= limit) {
            more = true;
            break outer;
          }
          items.push(r);
        }
        scannedTo = r.seq;
      }
      cursor = rows[rows.length - 1].seq;
      if (rows.length < batchSize) break;
      if (i === MAX_BATCHES - 1) more = true;
    }
    return { items, nextSeq: scannedTo, more };
  }
}
