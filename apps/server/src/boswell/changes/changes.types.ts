// BoswellOS connectors (AGPL-3.0). Change feed and watches: shared types and
// the pure rules (kinds, coalescing window, watch validation).
export const CHANGE_KINDS = [
  'page.created',
  'page.updated',
  'page.moved',
  'page.trashed',
  'page.restored',
  'comment.created',
  'database.created',
  'column.changed',
  'row.created',
  'row.updated',
  'row.deleted',
  'row.restored',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export const WATCH_ACTORS = ['ammon', 'grok'] as const;
export type WatchActor = (typeof WATCH_ACTORS)[number];

/** At most one page.updated per page per actor in this window. */
export const COALESCE_MS = 5 * 60 * 1000;
export const RETENTION_DAYS = 90;
export const MAX_WATCHES = 200;
export const MAX_INSTRUCTION_CHARS = 2000;
export const MAX_TITLE_CHARS = 500;
export const MAX_DETAIL_CHARS = 4000;
export const MAX_COLUMN_NAMES = 50;

const KIND_SET = new Set<string>(CHANGE_KINDS);
export const isChangeKind = (k: unknown): k is ChangeKind => typeof k === 'string' && KIND_SET.has(k);
export const isWatchActor = (a: unknown): a is WatchActor => a === 'ammon' || a === 'grok';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a hook hands to ChangeLogService.record. Never carries page or cell content. */
export interface ChangeInput {
  workspaceId: string;
  spaceId: string;
  kind: ChangeKind;
  pageId: string;
  rowId?: string | null;
  actorId?: string | null;
  /** Leave out to look it up (an API key's user is a bot). */
  actorIsBot?: boolean;
  title?: string | null;
  /** Ids and column NAMES only. */
  detail?: Record<string, unknown> | null;
  at?: Date;
}

export interface PageEditInput {
  workspaceId: string;
  spaceId: string;
  pageId: string;
  title?: string | null;
  actorId?: string | null;
  /** Leave out to look it up. */
  actorIsBot?: boolean;
}

/** A change as stored, camelCased by the database layer. */
export interface ChangeRecord {
  seq: number;
  at: string;
  kind: ChangeKind;
  spaceId: string;
  spaceSlug: string | null;
  pageId: string;
  slugId: string | null;
  rowId: string | null;
  actorId: string | null;
  actorName: string | null;
  actorIsBot: boolean;
  title: string | null;
  detail: Record<string, unknown> | null;
}

export interface WatchRecord {
  id: string;
  targetPageId: string;
  pageTitle: string | null;
  slugId: string | null;
  spaceSlug: string | null;
  kinds: ChangeKind[];
  instruction: string;
  actor: WatchActor;
  active: boolean;
  lastSeq: number;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export class ChangeValidationError extends Error {}

/** Column names only, trimmed, de-duplicated, capped. */
export function columnNames(names: unknown[]): string[] {
  const seen = new Set<string>();
  for (const n of names) {
    if (typeof n !== 'string') continue;
    const t = n.trim().slice(0, 100);
    if (t) seen.add(t);
    if (seen.size >= MAX_COLUMN_NAMES) break;
  }
  return [...seen];
}

/** An empty list means "every kind". */
export function cleanKinds(raw: unknown): ChangeKind[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ChangeValidationError('kinds must be a list of change kinds');
  const out: ChangeKind[] = [];
  for (const k of raw) {
    if (!isChangeKind(k)) {
      throw new ChangeValidationError(`Unknown change kind "${String(k).slice(0, 40)}". Kinds: ${CHANGE_KINDS.join(', ')}`);
    }
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

export interface WatchInput {
  id?: string;
  targetPageId: string;
  kinds: ChangeKind[];
  instruction: string;
  actor: WatchActor;
  active: boolean;
}

export function validateWatchInput(raw: any): WatchInput {
  if (!raw || typeof raw !== 'object') throw new ChangeValidationError('A watch needs a page, an instruction and an actor');
  const targetPageId = typeof raw.targetPageId === 'string' ? raw.targetPageId.trim().toLowerCase() : '';
  if (!UUID_RE.test(targetPageId)) throw new ChangeValidationError('targetPageId must be a page id');
  const instruction = typeof raw.instruction === 'string' ? raw.instruction.trim() : '';
  if (!instruction) throw new ChangeValidationError('instruction is required: say what the bot should do when this changes');
  if (instruction.length > MAX_INSTRUCTION_CHARS) {
    throw new ChangeValidationError(`instruction is at most ${MAX_INSTRUCTION_CHARS} characters`);
  }
  if (!isWatchActor(raw.actor)) throw new ChangeValidationError('actor must be "ammon" or "grok"');
  let id: string | undefined;
  if (raw.id !== undefined && raw.id !== null) {
    id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
    if (!UUID_RE.test(id)) throw new ChangeValidationError('id must be a watch id');
  }
  if (raw.active !== undefined && typeof raw.active !== 'boolean') throw new ChangeValidationError('active must be true or false');
  return {
    id,
    targetPageId,
    kinds: cleanKinds(raw.kinds),
    instruction,
    actor: raw.actor,
    active: raw.active ?? true,
  };
}

/** Plain words for a list of kinds, for approval cards. Empty list means anything. */
export function kindsInWords(kinds: ChangeKind[]): string {
  if (!kinds.length) return 'anything changes';
  const words: Record<ChangeKind, string> = {
    'page.created': 'a page is created',
    'page.updated': 'the text is edited',
    'page.moved': 'it is moved',
    'page.trashed': 'it is moved to the trash',
    'page.restored': 'it is restored from the trash',
    'comment.created': 'someone comments',
    'database.created': 'the database is created',
    'column.changed': 'a column changes',
    'row.created': 'a row is added',
    'row.updated': 'a row is changed',
    'row.deleted': 'a row is deleted',
    'row.restored': 'a row is restored',
  };
  const parts = kinds.map((k) => words[k]);
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`;
}

export function isoOf(v: unknown): string {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}
