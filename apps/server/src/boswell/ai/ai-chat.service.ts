// BoswellOS AI panel (AGPL-3.0). Chat storage and the streaming turn loop.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import type Anthropic from '@anthropic-ai/sdk';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { User } from '@docmost/db/types/entity.types';
import { PageService } from '../../core/page/services/page.service';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { ActionRefused, AiDB, PendingAction } from './ai.types';
import { AI_MODELS, AiModelKey, DEFAULT_MODEL } from './ai-pricing.config';
import { AiBudgetService, AiCapReachedError } from './ai-budget.service';
import { AiToolsService } from './ai-tools.service';
import { stubConnectorResults } from './ai-connectors.service';
import { AiTablesService, MAX_PROPOSAL_ROWS } from './ai-tables.service';
import { createLlmClient, LlmClient } from './ai-llm.client';
import { AiWatchService, withWatchTool } from './ai-watch.service';

export const MAX_TOOL_ROUNDS = 6;
const MAX_TOKENS = 8000;

export type Emit = (event: string, data: unknown) => void;

export interface TurnRequest {
  chatId?: string;
  message: string;
  model?: AiModelKey;
  pageId?: string;
  quickAction?: 'summarize';
}

// How to work with databases (tables of rows with typed columns).
export const DATABASE_RULES = [
  'Databases: some information lives in databases, which are tables of rows with typed columns, not in page text. For questions about records, lists, trackers, who or what is unpaid, open, due or in a given status, use the database tools (list_databases, describe_database, query_database, summarize_database). Use search_pages and read_page for prose and notes. If you are not sure which one holds the answer, check list_databases as well as searching pages.',
  'Never invent rows, names, amounts or totals. Every number you give must come from a tool result. For "how many", "total", "average" or anything "by" a column, use summarize_database, which counts every matching row; do not count rows yourself from a query. Always say how many rows an answer is based on, for example "12 of the 340 rows match" or "based on all 340 rows". When query_database returns fewer rows than its total, say "showing 25 of 1,442" and do not claim to have seen the rest; offer to filter or page further.',
  'Use column and choice names exactly as describe_database or the <current_database> block shows them. If a tool says a column or choice does not exist, fix the name from the list it gives; do not guess twice. If nothing matches, say so plainly.',
  'Write dates in plain form, like December 6, 2026, not 2026-12-06. Give money with a dollar sign and thousands commas. When you mention a database you looked at, link it with its url as a Markdown link, like [Invoices](/s/general/p/abc123).',
  `To change a database, call propose_add_rows, propose_update_rows or propose_delete_rows; the person then reviews a card and clicks Confirm, and nothing changes before that. To update or delete rows, first find them with query_database to get their rowId, and make sure you have the right rows. One proposal covers at most ${MAX_PROPOSAL_ROWS} rows; if more are needed, say so and suggest filtering in the grid or doing it in smaller batches. You cannot add or change columns, choices or views, or delete a whole database; if asked, say the person can do that in the database itself. Deleted rows go to the trash and can be restored.`,
  'When a <current_database> or <current_database_row> block is present, the person opened you from that database or from one of its rows; "this database" or "this row" means it.',
].join('\n\n');

function systemPrompt(user: User, now: Date) {
  const today = now.toLocaleDateString('en-US', {
    timeZone: 'America/Chicago',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  return [
    `You are the assistant inside BoswellOS, the Boswell family's private wiki (the people in it). You are talking with ${user.name || 'a family member'}. Today is ${today}.`,
    'Answer in clear, friendly Markdown. Keep answers short unless asked for more; people often read on phones.',
    'When a question may be answered by something written in the wiki, use search_pages and read_page before answering, and name the pages you used. Never invent what a page says. If the tools find nothing, or say a page is not available, say you could not find it in the pages you can see; do not guess about pages you cannot read.',
    'You cannot change the wiki yourself. To create a page or add to one, call propose_create_page or propose_append_to_page; the person then confirms with a button. Only do this when they ask for it.',
    'When a <current_page> block is present, the person opened you from that page; "this page" means it.',
    DATABASE_RULES,
  ].join('\n\n');
}

@Injectable()
export class AiChatService {
  private readonly logger = new Logger('BoswellAiChat');
  private readonly db: AiDB;
  private llm: LlmClient = createLlmClient();

  constructor(
    @InjectKysely() db: KyselyDB,
    private readonly budget: AiBudgetService,
    private readonly tools: AiToolsService,
    private readonly pageService: PageService,
    private readonly pageAccessService: PageAccessService,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly spaceRepo: SpaceRepo,
    private readonly pageRepo: PageRepo,
    private readonly dbTools: AiTablesService,
    private readonly watches?: AiWatchService,
  ) {
    this.db = db as unknown as AiDB;
  }

  /** For tests. */
  setLlmClient(llm: LlmClient) {
    this.llm = llm;
  }

  get configured() {
    return this.llm.configured;
  }

  // ---- chats -------------------------------------------------------------

  async listChats(user: User) {
    return this.db
      .selectFrom('boswellAiChats')
      .select(['id', 'title', 'createdAt', 'updatedAt'])
      .where('workspaceId', '=', user.workspaceId)
      .where('userId', '=', user.id)
      .orderBy('updatedAt', 'desc')
      .limit(200)
      .execute();
  }

  async ownChat(chatId: string, user: User) {
    const chat = await this.db
      .selectFrom('boswellAiChats')
      .selectAll()
      .where('id', '=', chatId)
      .where('workspaceId', '=', user.workspaceId)
      .where('userId', '=', user.id)
      .executeTakeFirst();
    if (!chat) throw new NotFoundException('Chat not found');
    return chat;
  }

  async getMessages(chatId: string, user: User) {
    const chat = await this.ownChat(chatId, user);
    const messages = await this.db
      .selectFrom('boswellAiMessages')
      .select(['id', 'role', 'content', 'model', 'pageId', 'actions', 'createdAt'])
      .where('chatId', '=', chat.id)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .execute();
    return { chat, messages };
  }

  async deleteChat(chatId: string, user: User) {
    const chat = await this.ownChat(chatId, user);
    await this.db.deleteFrom('boswellAiChats').where('id', '=', chat.id).execute();
  }

  // ---- turn --------------------------------------------------------------

  async runTurn(user: User, req: TurnRequest, emit: Emit, signal: AbortSignal) {
    const modelKey: AiModelKey = req.model && AI_MODELS[req.model] ? req.model : DEFAULT_MODEL;
    const model = AI_MODELS[modelKey].id;
    const text = (req.message ?? '').trim();
    if (!text && req.quickAction !== 'summarize') {
      throw new BadRequestException('Message is empty');
    }
    if (!this.llm.configured) {
      emit('error', { code: 'not_configured', message: 'AI is not set up on this server yet (no API key).' });
      return;
    }

    // Caps first, before anything is stored or sent.
    try {
      await this.budget.assertCanSpend(user.workspaceId, user.id);
    } catch (err) {
      if (err instanceof AiCapReachedError) {
        emit('error', { code: 'cap_reached', scope: err.scope, message: err.message, resetsAt: err.resetsAt.toISOString() });
        return;
      }
      throw err;
    }

    const chat = req.chatId
      ? await this.ownChat(req.chatId, user)
      : await this.db
          .insertInto('boswellAiChats')
          .values({ workspaceId: user.workspaceId, userId: user.id, title: null })
          .returningAll()
          .executeTakeFirstOrThrow();
    emit('chat', { chatId: chat.id });

    // The current page, read as this person. If they cannot open it, it is
    // silently left out.
    let pageBlock: string | null = null;
    let pageId: string | null = null;
    if (req.pageId) {
      const page = await this.tools.viewablePage(req.pageId, user);
      if (page) {
        pageId = page.id;
        const dbBlock = await this.dbTools.contextBlock(page as any, user);
        if ((page as any).isBase) {
          // A database page has no text of its own; the database block says it all.
          pageBlock = dbBlock;
        } else {
          const { markdown, truncated } = this.tools.pageMarkdown(page);
          pageBlock = `<current_page id="${page.id}" title="${escapeAttr(page.title || 'Untitled')}" space="${escapeAttr((page as any).space?.name ?? '')}">\n${markdown}${truncated ? '\n[page truncated]' : ''}\n</current_page>`;
          if (dbBlock) pageBlock += `\n${dbBlock}`;
        }
      }
    }

    const displayText =
      text || (req.quickAction === 'summarize' ? 'Summarize this page' : '');
    const askText =
      req.quickAction === 'summarize' && !text
        ? 'Summarize this page in a few short bullet points, then one line on anything that needs doing.'
        : text;
    const userContent: Anthropic.ContentBlockParam[] = [
      ...(pageBlock ? [{ type: 'text' as const, text: pageBlock }] : []),
      { type: 'text', text: askText },
    ];

    const history = await this.buildHistory(chat.id);
    await this.db
      .insertInto('boswellAiMessages')
      .values({
        chatId: chat.id,
        workspaceId: user.workspaceId,
        userId: user.id,
        role: 'user',
        content: displayText,
        apiContent: JSON.stringify(userContent),
        model,
        pageId,
      })
      .execute();
    if (!chat.title) {
      const title = displayText.replace(/\s+/g, ' ').slice(0, 80);
      await this.db.updateTable('boswellAiChats').set({ title }).where('id', '=', chat.id).execute();
      emit('title', { chatId: chat.id, title });
    }

    const messages: Anthropic.MessageParam[] = [
      ...history,
      { role: 'user', content: userContent },
    ];
    const turnMessages: Anthropic.MessageParam[] = [];
    const actions: PendingAction[] = [];
    const textParts: string[] = [];
    let costUsd = 0;
    let stoppedBy: string | null = null;

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      if (signal.aborted) {
        stoppedBy = 'aborted';
        break;
      }
      if (round > 0) {
        try {
          await this.budget.assertCanSpend(user.workspaceId, user.id);
        } catch (err) {
          if (err instanceof AiCapReachedError) {
            stoppedBy = 'cap';
            emit('error', { code: 'cap_reached', scope: err.scope, message: err.message, resetsAt: err.resetsAt.toISOString() });
            break;
          }
          throw err;
        }
      }

      const handle = this.llm.startTurn({
        model,
        system: [systemPrompt(user, new Date()), this.tools.connectors?.prompt(user)].filter(Boolean).join('\n\n'),
        messages: [...messages, ...turnMessages],
        tools: withWatchTool(this.tools.toolsFor(user), user),
        toolChoiceNone: round === MAX_TOOL_ROUNDS,
        maxTokens: MAX_TOKENS,
      });
      const onAbort = () => handle.abort();
      signal.addEventListener('abort', onAbort);
      if (round > 0 && textParts.length) emit('text', { delta: '\n\n' });
      handle.onText((delta) => emit('text', { delta }));

      let message: Anthropic.Message;
      try {
        message = await handle.final();
      } catch (err) {
        signal.removeEventListener('abort', onAbort);
        const partial = handle.partialUsage();
        if (partial) costUsd += await this.recordUsage(user, chat.id, model, partial);
        if (signal.aborted) {
          stoppedBy = 'aborted';
          break;
        }
        this.logger.warn(`model call failed: ${(err as any)?.status ?? ''} ${(err as Error)?.message}`);
        emit('error', { code: 'model_error', message: 'The AI service had a problem. Please try again in a moment.' });
        stoppedBy = 'error';
        break;
      }
      signal.removeEventListener('abort', onAbort);

      costUsd += await this.recordUsage(user, chat.id, model, message.usage);
      turnMessages.push({ role: 'assistant', content: message.content as any });
      const roundText = message.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      if (roundText) textParts.push(roundText);

      if (message.stop_reason === 'refusal') {
        const note = "I can't help with that one.";
        textParts.push(note);
        emit('text', { delta: note });
        break;
      }
      const toolUses = message.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );
      if (message.stop_reason !== 'tool_use' || toolUses.length === 0) break;

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        emit('tool', { id: tu.id, name: tu.name, status: 'running' });
        const r =
          message.stop_reason === 'tool_use'
            ? await this.tools.run(tu.name, tu.input, user)
            : { content: 'Input was cut off', isError: true, summary: 'Cut off' };
        emit('tool', { id: tu.id, name: tu.name, status: r.isError ? 'error' : 'done', summary: r.summary, ...(r.link ? { link: r.link } : {}) });
        if (r.action) {
          actions.push(r.action);
          emit('action', r.action);
        }
        results.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        });
      }
      turnMessages.push({ role: 'user', content: results });
    }

    // A turn must not end on unanswered tool calls, or the next turn would be
    // rejected. Close it with an assistant note.
    const lastMsg = turnMessages[turnMessages.length - 1];
    if (lastMsg && lastMsg.role === 'user') {
      turnMessages.push({ role: 'assistant', content: [{ type: 'text', text: '(stopped)' }] });
    }

    const content = textParts.join('\n\n') || (stoppedBy === 'aborted' ? '_Stopped._' : '');
    const saved =
      turnMessages.length > 0
        ? await this.db
            .insertInto('boswellAiMessages')
            .values({
              chatId: chat.id,
              workspaceId: user.workspaceId,
              userId: user.id,
              role: 'assistant',
              content,
              apiContent: JSON.stringify(stubConnectorResults(turnMessages)),
              model,
              pageId,
              actions: actions.length ? JSON.stringify(actions) : null,
            })
            .returning(['id'])
            .executeTakeFirst()
        : null;
    await this.db
      .updateTable('boswellAiChats')
      .set({ updatedAt: new Date() })
      .where('id', '=', chat.id)
      .execute();

    const usage = await this.budget.myUsage(user.workspaceId, user.id);
    emit('done', { chatId: chat.id, messageId: saved?.id ?? null, costUsd, usage });
  }

  private async recordUsage(user: User, chatId: string, model: string, u: Anthropic.Usage) {
    return this.budget.record({
      workspaceId: user.workspaceId,
      userId: user.id,
      chatId,
      model,
      usage: {
        inputTokens: u.input_tokens ?? 0,
        outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      },
    });
  }

  /** Rebuilds the model-facing conversation from stored rows, append-only. */
  private async buildHistory(chatId: string): Promise<Anthropic.MessageParam[]> {
    const rows = await this.db
      .selectFrom('boswellAiMessages')
      .select(['role', 'apiContent'])
      .where('chatId', '=', chatId)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .execute();
    const out: Anthropic.MessageParam[] = [];
    for (const row of rows) {
      const api = typeof row.apiContent === 'string' ? JSON.parse(row.apiContent) : row.apiContent;
      if (row.role === 'user') {
        const prev = out[out.length - 1];
        if (prev?.role === 'user' && Array.isArray(prev.content)) {
          // An earlier turn never got an answer; fold the two together.
          prev.content = [...(prev.content as any[]), ...api];
        } else {
          out.push({ role: 'user', content: api });
        }
      } else {
        if (out[out.length - 1]?.role !== 'user') continue;
        out.push(...(api as Anthropic.MessageParam[]));
      }
    }
    return out;
  }

  // ---- confirmed actions -------------------------------------------------

  /**
   * The message row is locked for the whole resolution, so a second click (or a
   * status refresh) waits, then sees the action is no longer pending and does
   * nothing. This is what keeps one approval from starting two jobs or writes.
   */
  async resolveAction(
    user: User,
    messageId: string,
    actionId: string,
    decision: 'confirm' | 'dismiss' | 'undo',
  ) {
    return this.db
      .transaction()
      .execute((trx) => this.resolveLocked(trx as unknown as AiDB, user, messageId, actionId, decision));
  }

  private async resolveLocked(
    db: AiDB,
    user: User,
    messageId: string,
    actionId: string,
    decision: 'confirm' | 'dismiss' | 'undo',
  ) {
    const msg = await db
      .selectFrom('boswellAiMessages')
      .select(['id', 'actions'])
      .where('id', '=', messageId)
      .where('userId', '=', user.id)
      .where('workspaceId', '=', user.workspaceId)
      .forUpdate()
      .executeTakeFirst();
    if (!msg) throw new NotFoundException('Message not found');
    const actions: PendingAction[] =
      (typeof msg.actions === 'string' ? JSON.parse(msg.actions) : msg.actions) ?? [];
    const action = actions.find((a) => a.id === actionId);
    if (!action) throw new NotFoundException('Action not found');
    if (decision === 'undo') {
      // Only a finished database add or delete can be reversed, once.
      if (action.status !== 'done' || (action.type !== 'add_rows' && action.type !== 'delete_rows')) return action;
      try {
        await this.dbTools.undo(action, user);
        action.status = 'undone';
      } catch (err) {
        action.error = this.actionError(err);
        this.logger.warn(`undo ${action.type} failed: ${(err as Error)?.message}`);
      }
      return this.saveActions(db, msg.id, actions, action);
    }
    if (action.status !== 'pending') return action;

    if (decision === 'dismiss') {
      action.status = 'dismissed';
    } else {
      try {
        action.result = await this.execute(action, user);
        action.status = 'done';
      } catch (err) {
        action.status = 'failed';
        action.error = this.actionError(err);
        this.logger.warn(`action ${action.type} failed: ${(err as Error)?.message}`);
      }
    }
    return this.saveActions(db, msg.id, actions, action);
  }

  private actionError(err: unknown): string {
    if (err instanceof ActionRefused) return err.message;
    return err instanceof ForbiddenException || err instanceof NotFoundException
      ? 'You do not have permission to do that.'
      : 'That did not work. Please try again.';
  }

  private async saveActions(db: AiDB, messageId: string, actions: PendingAction[], action: PendingAction) {
    await db
      .updateTable('boswellAiMessages')
      .set({ actions: JSON.stringify(actions) })
      .where('id', '=', messageId)
      .execute();
    return action;
  }

  /** Same permission checks as Docmost's own page controller. */
  private async execute(action: PendingAction, user: User) {
    if (action.type === 'watch_page') return this.watches!.execute(action, user);
    if (action.type === 'add_rows' || action.type === 'update_rows' || action.type === 'delete_rows') {
      return this.dbTools.execute(action, user);
    }
    if (action.type === 'draft_reply') {
      if (!this.tools.connectors) throw new ActionRefused('Connectors are not available.');
      return this.tools.connectors.executeDraft(action, user);
    }
    if (action.type === 'create_page') {
      if (action.parentPageId) {
        const parent = await this.pageRepo.findById(action.parentPageId);
        if (!parent || parent.deletedAt || parent.spaceId !== action.spaceId) {
          throw new NotFoundException('Parent page not found');
        }
        await this.pageAccessService.validateCanEdit(parent, user);
      } else {
        const ability = await this.spaceAbility.createForUser(user, action.spaceId);
        if (ability.cannot(SpaceCaslAction.Create, SpaceCaslSubject.Page)) {
          throw new ForbiddenException();
        }
      }
      const page = await this.pageService.create(user.id, user.workspaceId, {
        spaceId: action.spaceId,
        parentPageId: action.parentPageId ?? undefined,
        title: action.title,
        content: action.markdown,
        format: 'markdown',
      });
      const space = await this.spaceRepo.findById(page.spaceId, user.workspaceId);
      return { pageId: page.id, slugId: page.slugId, title: page.title, spaceSlug: space.slug };
    }

    const page = await this.pageRepo.findById(action.pageId);
    if (!page || page.deletedAt || page.workspaceId !== user.workspaceId) {
      throw new NotFoundException('Page not found');
    }
    await this.pageAccessService.validateCanEdit(page, user);
    await this.pageService.update(
      page,
      { pageId: page.id, content: action.markdown, format: 'markdown', operation: 'append' },
      user,
    );
    const space = await this.spaceRepo.findById(page.spaceId, user.workspaceId);
    return { pageId: page.id, slugId: page.slugId, title: page.title, spaceSlug: space.slug };
  }
}

function escapeAttr(s: string) {
  return s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]);
}
