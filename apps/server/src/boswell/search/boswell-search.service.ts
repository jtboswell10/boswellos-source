// BoswellOS connectors (AGPL-3.0).
// One search over pages, text inside attached files, and database rows, with
// exactly the permission rules pages have: the person must be in the space
// (archived spaces left out unless asked for), must pass the page-level
// restriction check on the page that holds the hit, and trashed pages, rows
// and files never show. A file inherits the page it sits on; a row inherits
// its database page and opens its own page when it has a live one.
import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { SearchService } from '../../core/search/search.service';
import {
  escapeHtml,
  highlightSnippet,
  rowSearchText,
} from './row-text';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const tsquery = require('pg-tsquery')();

export type SearchHitKind = 'page' | 'attachment' | 'row';

export interface SearchHit {
  kind: SearchHitKind;
  /** The page the hit opens. */
  pageId: string;
  slugId: string;
  spaceId: string;
  title: string;
  /** Text around the match; matched words are wrapped in <b>. Never empty
   *  for attachments and rows (it says where the match was found). */
  snippet: string;
  attachmentId?: string;
  fileName?: string;
  rowId?: string;
  /** The database page a row belongs to. */
  databasePageId?: string;
  // extras for display
  space?: { id: string; name: string; slug: string; archivedAt?: Date | null };
  updatedAt?: Date | string | null;
  rank?: number;
}

export interface BoswellSearchOpts {
  spaceId?: string;
  limit?: number;
  includeArchived?: boolean;
  /** Default: all three. */
  kinds?: SearchHitKind[];
}

export interface SearchUser {
  id: string;
  workspaceId: string;
}

const CANDIDATE_FACTOR = 3;
const MAX_CANDIDATES = 90;

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}

/** Tsquery text for a person's words, same builder pages use. '' = nothing to search. */
export function buildTsQuery(query: string): string {
  const q = (query ?? '').trim();
  if (!q) return '';
  try {
    return String(tsquery(q + '*') ?? '');
  } catch {
    return '';
  }
}

/**
 * Keep the candidates whose holding page the person may open. `holders` maps
 * a candidate to the page ids that must all be open to them. Pure given the
 * accessible set.
 */
export function keepAccessible<T>(
  candidates: T[],
  pageIdsOf: (c: T) => string[],
  accessible: Set<string>,
): T[] {
  return candidates.filter((c) => pageIdsOf(c).every((id) => accessible.has(id)));
}

@Injectable()
export class BoswellSearchService {
  private readonly logger = new Logger('BoswellSearch');

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly searchService: SearchService,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
  ) {}

  /** Pages, files and rows in one ranked list. */
  async search(
    query: string,
    user: SearchUser,
    opts: BoswellSearchOpts = {},
  ): Promise<SearchHit[]> {
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const kinds = new Set<SearchHitKind>(opts.kinds ?? ['page', 'attachment', 'row']);
    const hits: SearchHit[] = [];

    if (kinds.has('page')) hits.push(...(await this.pageHits(query, user, opts, limit)));
    const extraKinds = [...kinds].filter((k) => k !== 'page') as SearchHitKind[];
    if (extraKinds.length) {
      hits.push(...(await this.extraHits(query, user, { ...opts, limit, kinds: extraKinds })));
    }
    return mergeHits(hits, limit);
  }

  private async pageHits(
    query: string,
    user: SearchUser,
    opts: BoswellSearchOpts,
    limit: number,
  ): Promise<SearchHit[]> {
    const base = {
      query,
      spaceId: opts.spaceId,
      limit,
      includeArchived: opts.includeArchived,
    } as any;
    const sopts = { userId: user.id, workspaceId: user.workspaceId };
    let { items } = await this.searchService.searchPage(base, sopts);
    if (items.length === 0) {
      ({ items } = await this.searchService.searchPage(
        { ...base, titleOnly: true },
        sopts,
      ));
    }
    return items.map((p: any) => pageToHit(p));
  }

  /** Attachment and row hits only. Never throws: a failure is logged and gives no hits. */
  async extraHits(
    query: string,
    user: SearchUser,
    opts: BoswellSearchOpts = {},
  ): Promise<SearchHit[]> {
    const tsq = buildTsQuery(query);
    if (!tsq) return [];
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const kinds = new Set<SearchHitKind>(opts.kinds ?? ['attachment', 'row']);
    const out: SearchHit[] = [];
    try {
      if (kinds.has('attachment')) {
        out.push(...(await this.attachmentHits(query, tsq, user, opts, limit)));
      }
      if (kinds.has('row')) {
        out.push(...(await this.rowHits(query, tsq, user, opts, limit)));
      }
    } catch (err) {
      this.logger.warn(`file/row search failed: ${(err as Error)?.message ?? err}`);
      return [];
    }
    return mergeHits(out, limit);
  }

  // ------------------------------------------------------------ scope SQL

  /** Space rules shared by both queries, applied to a `pages` alias. */
  private scope(qb: any, pagesAlias: string, user: SearchUser, opts: BoswellSearchOpts) {
    const col = `${pagesAlias}.spaceId`;
    let out = qb.where(
      col,
      'in',
      this.spaceMemberRepo.getUserSpaceIdsQuery(user.id, {
        excludeArchived: !opts.includeArchived && !opts.spaceId,
        keepArchivedSpaceId: opts.spaceId,
      }),
    );
    if (opts.spaceId) out = out.where(col, '=', opts.spaceId);
    return out;
  }

  /** Candidate files, best first, before page-level permission. */
  attachmentCandidatesQuery(
    query: string,
    tsq: string,
    user: SearchUser,
    opts: BoswellSearchOpts,
    n: number,
    offset = 0,
  ) {
    const q = sql`to_tsquery('english', f_unaccent(${tsq}))`;
    const like = `%${escapeLike(query.trim().toLowerCase())}%`;
    const db: any = this.db;
    const qb = db
      .selectFrom('attachments as a')
      .innerJoin('pages as p', 'p.id', 'a.pageId')
      .innerJoin('spaces as s', 's.id', 'p.spaceId')
      .select([
        'a.id as id',
        'a.fileName as fileName',
        'a.pageId as pageId',
        'a.updatedAt as updatedAt',
        'p.slugId as slugId',
        'p.title as pageTitle',
        'p.spaceId as spaceId',
        's.name as spaceName',
        's.slug as spaceSlug',
        's.archivedAt as spaceArchivedAt',
        sql<number>`ts_rank(a.tsv, ${q})`.as('rank'),
        sql<boolean>`(a.tsv @@ ${q})`.as('inText'),
      ])
      .where('a.workspaceId', '=', user.workspaceId)
      .where('a.type', '=', 'file')
      .where('a.deletedAt', 'is', null)
      .where('p.deletedAt', 'is', null)
      .where('p.workspaceId', '=', user.workspaceId)
      .where(sql<boolean>`(a.tsv @@ ${q} or lower(a.file_name) like ${like} escape '\\')`)
      .orderBy('rank', 'desc')
      .orderBy('a.updatedAt', 'desc')
      .orderBy('a.id')
      .limit(n)
      .offset(offset);
    return this.scope(qb, 'p', user, opts);
  }

  /** Candidate rows, best first, before page-level permission. */
  rowCandidatesQuery(
    tsq: string,
    user: SearchUser,
    opts: BoswellSearchOpts,
    n: number,
    offset = 0,
  ) {
    const q = sql`to_tsquery('english', ${tsq})`;
    // The row's values in columns that still exist. Values of soft-deleted
    // columns stay in `cells` (and in search_tsv), so every use below goes
    // through this: the match is re-checked on it and snippets are cut from it.
    const live = sql`(select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                       from jsonb_each(r.cells) e
                       where exists (select 1 from base_properties bp
                                     where bp.page_id = r.page_id and bp.id = e.key and bp.deleted_at is null))`;
    const db: any = this.db;
    const qb = db
      .selectFrom('baseRows as r')
      .innerJoin('pages as p', 'p.id', 'r.pageId')
      .innerJoin('spaces as s', 's.id', 'p.spaceId')
      .leftJoin('pages as rp', (j: any) =>
        j
          .onRef('rp.id', '=', 'r.boswellPageId')
          .on('rp.deletedAt', 'is', null)
          .onRef('rp.spaceId', '=', 'p.spaceId'),
      )
      .select([
        'r.id as id',
        live.as('cells'),
        'r.pageId as databasePageId',
        'r.updatedAt as updatedAt',
        'p.slugId as databaseSlugId',
        'p.title as databaseTitle',
        'p.spaceId as spaceId',
        'rp.id as rowPageId',
        'rp.slugId as rowSlugId',
        'rp.title as rowTitle',
        's.name as spaceName',
        's.slug as spaceSlug',
        's.archivedAt as spaceArchivedAt',
        sql<string | null>`(select case when jsonb_typeof(r.cells -> bp.id) = 'string' then r.cells ->> bp.id end
                            from base_properties bp
                            where bp.page_id = r.page_id and bp.is_primary and bp.deleted_at is null
                            limit 1)`.as('primaryText'),
        sql<number>`ts_rank(r.search_tsv, ${q})`.as('rank'),
      ])
      .where('r.workspaceId', '=', user.workspaceId)
      .where('r.deletedAt', 'is', null)
      .where('p.deletedAt', 'is', null)
      .where('p.workspaceId', '=', user.workspaceId)
      .where(sql<boolean>`r.search_tsv @@ ${q}`)
      .where(sql<boolean>`boswell_row_tsv(${live}) @@ ${q}`)
      .orderBy('rank', 'desc')
      .orderBy('r.updatedAt', 'desc')
      .orderBy('r.id')
      .limit(n)
      .offset(offset);
    return this.scope(qb, 'p', user, opts);
  }

  private async accessibleIds(ids: string[], user: SearchUser, spaceId?: string) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Set<string>();
    const ok = await this.pagePermissionRepo.filterAccessiblePageIds({
      pageIds: unique,
      userId: user.id,
      spaceId,
    });
    return new Set(ok);
  }

  private async attachmentHits(
    query: string,
    tsq: string,
    user: SearchUser,
    opts: BoswellSearchOpts,
    limit: number,
  ): Promise<SearchHit[]> {
    const n = Math.min(limit * CANDIDATE_FACTOR, MAX_CANDIDATES);
    const kept = await pagedKeep<any>(
      (offset) => this.attachmentCandidatesQuery(query, tsq, user, opts, n, offset).execute(),
      async (rows) => {
        const accessible = await this.accessibleIds(rows.map((r) => r.pageId), user, opts.spaceId);
        return keepAccessible(rows, (r) => [r.pageId], accessible);
      },
      n,
      limit,
    );
    if (kept.length === 0) return [];

    // highlight only the ones we will return
    const heads: any[] = await sql<{ id: string; hl: string }>`
      select id, ts_headline('english', substring(text_content, 1, 100000),
                             to_tsquery('english', f_unaccent(${tsq})),
                             'MinWords=9, MaxWords=10, MaxFragments=3') as hl
      from attachments
      where id = any(${kept.filter((r) => r.inText).map((r) => r.id)}::uuid[])`
      .execute(this.db)
      .then((r) => r.rows);
    const hlById = new Map(heads.map((h) => [h.id, String(h.hl ?? '')]));
    return kept.map((r) => attachmentToHit(r, hlById.get(r.id) ?? ''));
  }

  private async rowHits(
    query: string,
    tsq: string,
    user: SearchUser,
    opts: BoswellSearchOpts,
    limit: number,
  ): Promise<SearchHit[]> {
    const n = Math.min(limit * CANDIDATE_FACTOR, MAX_CANDIDATES);
    // pages checked so far, so a later round does not ask again
    const accessible = new Set<string>();
    const kept = await pagedKeep<any>(
      (offset) => this.rowCandidatesQuery(tsq, user, opts, n, offset).execute(),
      async (rows) => {
        const ids = await this.accessibleIds(
          rows.flatMap((r) => [r.databasePageId, r.rowPageId].filter(Boolean)),
          user,
          opts.spaceId,
        );
        ids.forEach((i) => accessible.add(i));
        return keepAccessible(rows, (r) => [r.databasePageId], ids);
      },
      n,
      limit,
    );
    return kept.map((r) => rowToHit(r, query, accessible));
  }
}

/**
 * Fetch candidate pages (offset paging) and keep what passes `keep`, until
 * `limit` are kept, the candidates run out, or MAX_ROUNDS rounds are done.
 * The permission filter runs after the candidate cap, so one round can come up
 * short even when more valid results exist further down.
 */
export const MAX_ROUNDS = 5;
export async function pagedKeep<T>(
  fetchPage: (offset: number) => Promise<T[]>,
  keep: (rows: T[]) => Promise<T[]>,
  pageSize: number,
  limit: number,
): Promise<T[]> {
  const out: T[] = [];
  for (let round = 0; round < MAX_ROUNDS && out.length < limit; round++) {
    const rows = await fetchPage(round * pageSize);
    if (rows.length) out.push(...(await keep(rows)));
    if (rows.length < pageSize) break;
  }
  return out.slice(0, limit);
}

// ---------------------------------------------------------------- shaping

export function pageToHit(p: any): SearchHit {
  return {
    kind: 'page',
    pageId: p.id,
    slugId: p.slugId,
    spaceId: p.space?.id ?? p.spaceId ?? '',
    title: p.title || 'Untitled',
    snippet: String(p.highlight ?? ''),
    space: p.space
      ? { id: p.space.id, name: p.space.name, slug: p.space.slug, archivedAt: p.space.archivedAt ?? null }
      : undefined,
    updatedAt: p.updatedAt ?? null,
    rank: Number(p.rank ?? 0),
  };
}

function flatten(s: string): string {
  return s.replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
}

export function attachmentToHit(r: any, headline: string): SearchHit {
  const where = `In file on "${escapeHtml(String(r.pageTitle || 'Untitled'))}"`;
  const body = flatten(headline);
  return {
    kind: 'attachment',
    pageId: r.pageId,
    slugId: r.slugId,
    spaceId: r.spaceId,
    title: r.fileName,
    snippet: body ? `${where}: ${body}` : `${where}: matches the file name`,
    attachmentId: r.id,
    fileName: r.fileName,
    space: { id: r.spaceId, name: r.spaceName, slug: r.spaceSlug, archivedAt: r.spaceArchivedAt ?? null },
    updatedAt: r.updatedAt ?? null,
    rank: Number(r.rank ?? 0),
  };
}

/** `accessible` holds the page ids the person may open (row page checked too). */
export function rowToHit(r: any, query: string, accessible: Set<string>): SearchHit {
  // the row's own page (title and link) only when the person can open it
  const ownPage = r.rowPageId && accessible.has(r.rowPageId);
  const title =
    (ownPage && r.rowTitle && String(r.rowTitle).trim()) ||
    (r.primaryText && String(r.primaryText).trim()) ||
    'Untitled row';
  const where = `Row in "${escapeHtml(String(r.databaseTitle || 'Untitled'))}"`;
  const body = highlightSnippet(rowSearchText(r.cells), query);
  return {
    kind: 'row',
    pageId: ownPage ? r.rowPageId : r.databasePageId,
    slugId: ownPage ? r.rowSlugId : r.databaseSlugId,
    spaceId: r.spaceId,
    title,
    snippet: body ? `${where}: ${body}` : where,
    rowId: r.id,
    databasePageId: r.databasePageId,
    space: { id: r.spaceId, name: r.spaceName, slug: r.spaceSlug, archivedAt: r.spaceArchivedAt ?? null },
    updatedAt: r.updatedAt ?? null,
    rank: Number(r.rank ?? 0),
  };
}

/** Best rank first (stable), at most `limit`. */
export function mergeHits(hits: SearchHit[], limit: number): SearchHit[] {
  return hits
    .map((h, i) => ({ h, i }))
    .sort((a, b) => (b.h.rank ?? 0) - (a.h.rank ?? 0) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.h);
}

/**
 * Shape a hit like a page result so the search box shows it unchanged: the id
 * is unique per hit (list keys), the page link comes from slugId and the
 * space, title is the file or row title, highlight says where it matched.
 */
export function hitToSearchItem(h: SearchHit): Record<string, any> {
  const unique =
    h.kind === 'attachment' ? `attachment:${h.attachmentId}` : h.kind === 'row' ? `row:${h.rowId}` : h.pageId;
  return {
    id: unique,
    pageId: h.pageId,
    slugId: h.slugId,
    title: h.title,
    icon: null,
    highlight: h.snippet,
    matchedText: [],
    wholeWord: true,
    rank: h.rank ?? 0,
    updatedAt: h.updatedAt,
    createdAt: h.updatedAt,
    space: h.space,
    kind: h.kind,
    attachmentId: h.attachmentId,
    fileName: h.fileName,
    rowId: h.rowId,
    databasePageId: h.databasePageId,
  };
}

/** What the chat's search_pages tool hands back to the model. */
export function chatSearchResult(
  query: string,
  hits: SearchHit[],
): { content: string; summary: string } {
  const results = hits.map((h) => ({
    kind: h.kind,
    pageId: h.pageId,
    title: h.title || 'Untitled',
    space: h.space?.name,
    snippet: h.snippet.replace(/<\/?b>/g, '').slice(0, 300),
    ...(h.attachmentId ? { attachmentId: h.attachmentId, fileName: h.fileName } : {}),
    ...(h.rowId ? { rowId: h.rowId, databasePageId: h.databasePageId } : {}),
  }));
  return {
    content: JSON.stringify({ results }),
    summary: `Searched for "${query}": ${results.length} result${results.length === 1 ? '' : 's'}`,
  };
}
