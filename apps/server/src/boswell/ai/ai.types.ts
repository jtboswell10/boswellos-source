// BoswellOS AI panel (AGPL-3.0). Table types for our own tables. They are
// kept out of the generated db.d.ts so upstream regenerations never touch them.
import { ColumnType, Generated, Kysely } from 'kysely';
import { DbInterface } from '@docmost/db/types/db.interface';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Json = ColumnType<any, any, any>;
type Money = number;

export interface BoswellAiChatsTable {
  id: Generated<string>;
  workspaceId: string;
  userId: string;
  title: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface BoswellAiMessagesTable {
  id: Generated<string>;
  chatId: string;
  workspaceId: string;
  userId: string;
  role: 'user' | 'assistant';
  // What the person sees (markdown).
  content: string;
  // What the model sees: Anthropic MessageParam content (user turn) or the
  // list of MessageParams the turn produced (assistant turn).
  apiContent: Json;
  model: string | null;
  pageId: string | null;
  actions: Json | null;
  createdAt: Timestamp;
}

export interface BoswellAiUsageTable {
  id: Generated<string>;
  workspaceId: string;
  userId: string;
  chatId: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: Money;
  createdAt: Timestamp;
}

export interface BoswellAiSettingsTable {
  workspaceId: string;
  orgMonthlyCapUsd: Money;
  defaultUserCapUsd: Money;
  updatedAt: Timestamp;
}

export interface BoswellAiUserCapsTable {
  workspaceId: string;
  userId: string;
  monthlyCapUsd: Money;
  updatedAt: Timestamp;
}

export interface BoswellAiTables {
  boswellAiChats: BoswellAiChatsTable;
  boswellAiMessages: BoswellAiMessagesTable;
  boswellAiUsage: BoswellAiUsageTable;
  boswellAiSettings: BoswellAiSettingsTable;
  boswellAiUserCaps: BoswellAiUserCapsTable;
}

export type AiDB = Kysely<DbInterface & BoswellAiTables>;

export type ActionStatus = 'pending' | 'done' | 'dismissed' | 'failed' | 'undone';

/** One row as shown on a database proposal card. All strings are ready to display. */
export interface DbRowPreview {
  rowId?: string;
  title: string;
  /** add: the values the new row will have. */
  values?: { column: string; value: string }[];
  /** update: before and after for each changed cell. */
  changes?: { column: string; before: string; after: string }[];
}

interface DbActionBase {
  id: string;
  status: ActionStatus;
  databaseId: string;
  databaseTitle: string;
  databaseSlugId: string;
  spaceSlug: string;
  /** Plain-words sentence for the card heading, e.g. "Add 3 rows to Invoices". */
  summary: string;
  rows: DbRowPreview[];
  result?: ActionResult;
  error?: string;
}

export type PendingAction =
  | import('./ai-watch.service').WatchProposal
  | {
      id: string;
      type: 'create_page';
      status: ActionStatus;
      spaceId: string;
      spaceName?: string;
      parentPageId?: string | null;
      title: string;
      markdown: string;
      result?: ActionResult;
      error?: string;
    }
  | {
      id: string;
      type: 'append_to_page';
      status: ActionStatus;
      pageId: string;
      pageTitle?: string;
      markdown: string;
      result?: ActionResult;
      error?: string;
    }
  | (DbActionBase & {
      type: 'add_rows';
      /** One cell map per row, keyed by column id (what the service stores). */
      cells: Record<string, unknown>[];
    })
  | (DbActionBase & {
      type: 'update_rows';
      updates: {
        rowId: string;
        /** Patch by column id; null clears a cell. */
        cells: Record<string, unknown>;
        /** The current value of each changed cell when proposed (absent = empty). */
        before: Record<string, unknown>;
      }[];
    })
  | (DbActionBase & { type: 'delete_rows'; rowIds: string[] })
  | {
      // BoswellOS connectors: ask Ammon for a Gmail draft. Approval calls the bridge.
      id: string;
      type: 'draft_reply';
      status: ActionStatus;
      mailbox: string;
      mailboxKind?: string;
      threadId: string;
      subject: string;
      guidance?: string;
      summary: string;
      jobId?: string;
      jobStatus?: string;
      result?: ActionResult;
      error?: string;
    };

export interface ActionResult {
  pageId: string;
  slugId: string;
  title: string;
  spaceSlug: string;
  /** Database actions: how many rows were changed. */
  count?: number;
  /** Database actions: the rows touched, so "Undo" knows what to reverse. */
  rowIds?: string[];
}

export interface ToolRunResult {
  content: string;
  isError?: boolean;
  summary: string; // short line shown in the chat ("Searched for 'x': 2 pages")
  action?: PendingAction;
  /** A page or database this answer came from; the chat shows it as a link. */
  link?: { title: string; url: string };
}

/** Thrown by a database action with a message that is safe to show the person. */
export class ActionRefused extends Error {}
