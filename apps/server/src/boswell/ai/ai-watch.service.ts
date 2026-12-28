// BoswellOS connectors (AGPL-3.0). The chat tool propose_watch: "when this
// page or database changes, have Ammon or Grok do that". Like every write in
// the chat it is a proposal the person approves with a button; nothing is set
// until then. Only the connector owner is offered it. The model never gets to
// write the instruction text into a bot's mouth: the card shows it in full.
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { User } from '@docmost/db/types/entity.types';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { isConnectorOwner } from '../changes/connector-owner';
import { WatchesService } from '../changes/watches.service';
import {
  ChangeValidationError,
  CHANGE_KINDS,
  MAX_INSTRUCTION_CHARS,
  WATCH_ACTORS,
  cleanKinds,
  isWatchActor,
  kindsInWords,
} from '../changes/changes.types';
import type { ActionResult, PendingAction, ToolRunResult } from './ai.types';

export const WATCH_TOOLS: Anthropic.Tool[] = [
  {
    name: 'propose_watch',
    description:
      'Propose a watch: when a page or database changes, Ammon or Grok does something. Nothing is set until the person clicks Confirm in the chat, so tell them to review the card. Use only when they ask to be told, or to have a bot act, when something changes. page_id is the page or database (from search_pages or list_databases). kinds says which changes count; leave it out for any change. instruction is what the bot should do, as the person asked, kept short. Never add anything the person did not ask for.',
    input_schema: {
      type: 'object',
      properties: {
        page_id: { type: 'string', description: 'The page or database to watch.' },
        kinds: {
          type: 'array',
          items: { type: 'string', enum: [...CHANGE_KINDS] },
          description: 'Which changes count. Leave out for all of them.',
        },
        instruction: { type: 'string', description: 'What the bot should do when it changes.' },
        actor: { type: 'string', enum: [...WATCH_ACTORS], description: 'Which bot does it: ammon or grok.' },
      },
      required: ['page_id', 'instruction', 'actor'],
    },
  },
];
export const WATCH_TOOL_NAMES = new Set(WATCH_TOOLS.map((t) => t.name));

/** propose_watch is for the connector owner only (an owner whose email is in BOSWELL_CONNECTOR_USERS). */
export const isWatchManager = (user: Pick<User, 'role' | 'email'>) => isConnectorOwner(user);

/** The tool list for one person: propose_watch only for owners and admins. */
export function withWatchTool(tools: Anthropic.Tool[], user: Pick<User, 'role' | 'email'>): Anthropic.Tool[] {
  return isWatchManager(user) ? tools : tools.filter((t) => !WATCH_TOOL_NAMES.has(t.name));
}

export interface WatchProposal {
  id: string;
  type: 'watch_page';
  status: 'pending' | 'done' | 'dismissed' | 'failed' | 'undone';
  pageId: string;
  pageTitle: string;
  /** The card heading, in plain words. */
  summary: string;
  /** The card body: what happens, in full. */
  markdown: string;
  kinds: string[];
  actor: 'ammon' | 'grok';
  instruction: string;
  result?: ActionResult;
  error?: string;
}

const botName = (a: 'ammon' | 'grok') => (a === 'ammon' ? 'Ammon' : 'Grok');

/** "Watch "<page title>"? When <plain words>, <Ammon or Grok> will: <instruction>" */
export function watchCardText(title: string, kinds: any[], actor: 'ammon' | 'grok', instruction: string) {
  return `Watch "${title}"? When ${kindsInWords(kinds)}, ${botName(actor)} will: ${instruction}`;
}

@Injectable()
export class AiWatchService {
  private readonly logger = new Logger('BoswellAiWatch');

  constructor(
    private readonly watches: WatchesService,
    private readonly pageRepo: PageRepo,
    private readonly spaceRepo: SpaceRepo,
    private readonly pageAccess: PageAccessService,
  ) {}

  async run(name: string, input: any, user: User): Promise<ToolRunResult> {
    if (name !== 'propose_watch') return { content: `Unknown tool ${name}`, isError: true, summary: 'Unknown tool' };
    try {
      return await this.propose(input, user);
    } catch (err) {
      if (err instanceof ChangeValidationError) {
        return { content: err.message, isError: true, summary: 'Could not do that' };
      }
      if (err instanceof ForbiddenException || err instanceof NotFoundException) {
        return { content: 'No page with that id exists, or you do not have access to it.', isError: true, summary: 'Page not available' };
      }
      this.logger.warn(`propose_watch failed: ${(err as Error)?.message}`);
      return { content: 'The tool failed. Try again or answer without it.', isError: true, summary: 'Tool failed' };
    }
  }

  private async viewable(pageId: unknown, user: User) {
    if (typeof pageId !== 'string' || !pageId.trim() || pageId.length > 200) return null;
    const page = await this.pageRepo.findById(pageId.trim(), { includeContent: false, includeSpace: true });
    if (!page || page.deletedAt || page.workspaceId !== user.workspaceId) return null;
    try {
      await this.pageAccess.validateCanView(page, user);
    } catch {
      return null;
    }
    return page;
  }

  private async propose(input: any, user: User): Promise<ToolRunResult> {
    if (!isWatchManager(user)) {
      return { content: 'Only the connector owner can set up watches.', isError: true, summary: 'Not allowed' };
    }
    const instruction = typeof input?.instruction === 'string' ? input.instruction.trim() : '';
    if (!instruction) throw new ChangeValidationError('instruction is required: what should the bot do when it changes?');
    if (instruction.length > MAX_INSTRUCTION_CHARS) {
      throw new ChangeValidationError(`instruction is at most ${MAX_INSTRUCTION_CHARS} characters`);
    }
    if (!isWatchActor(input?.actor)) throw new ChangeValidationError('actor must be "ammon" or "grok"');
    const kinds = cleanKinds(input?.kinds);
    const page = await this.viewable(input?.page_id ?? input?.pageId, user);
    if (!page) {
      return { content: 'No page with that id exists, or you do not have access to it.', isError: true, summary: 'Page not available' };
    }
    const title = page.title || 'Untitled';
    const text = watchCardText(title, kinds, input.actor, instruction);
    const action: WatchProposal = {
      id: randomUUID(),
      type: 'watch_page',
      status: 'pending',
      pageId: page.id,
      pageTitle: title,
      summary: text,
      markdown: text,
      kinds,
      actor: input.actor,
      instruction,
    };
    return {
      content:
        'Shown to the person as a proposal with a Confirm button. No watch has been set yet; ask them to review it and click Confirm.',
      summary: `Proposed a watch on "${title}"`,
      action: action as unknown as PendingAction,
    };
  }

  /** Runs an approved proposal as the person: same checks again, then the watch is set. */
  async execute(action: WatchProposal, user: User): Promise<ActionResult> {
    if (!isWatchManager(user)) throw new ForbiddenException();
    const page = await this.viewable(action.pageId, user);
    if (!page) throw new NotFoundException('Page not found');
    await this.watches.set(
      { id: user.id, workspaceId: user.workspaceId, role: user.role, email: user.email, isBotKey: false },
      { targetPageId: page.id, kinds: action.kinds, instruction: action.instruction, actor: action.actor, active: true },
    );
    const space = await this.spaceRepo.findById(page.spaceId, user.workspaceId);
    return { pageId: page.id, slugId: page.slugId, title: page.title ?? '', spaceSlug: space.slug };
  }
}
