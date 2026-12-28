// BoswellOS AI panel (AGPL-3.0). Tools the model can call. Every tool runs as
// the signed-in person through Docmost's own services and permission checks,
// so the model can only ever see what that person could open themselves.
// Writes are never done here: they become proposals the person confirms.
import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { User } from '@docmost/db/types/entity.types';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { SearchService } from '../../core/search/search.service';
import { SpaceMemberService } from '../../core/space/services/space-member.service';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { jsonToMarkdown } from '../../collaboration/collaboration.util';
import { PendingAction, ToolRunResult } from './ai.types';
import { AiTablesService, DB_TOOLS, DB_TOOL_NAMES } from './ai-tables.service';
import { AiConnectorsService, CONNECTOR_TOOL_NAMES } from './ai-connectors.service';
import { BoswellSearchService, chatSearchResult } from '../search/boswell-search.service';
import { AiWatchService, WATCH_TOOLS, WATCH_TOOL_NAMES } from './ai-watch.service';

export type { ToolRunResult };

export const MAX_PAGE_CHARS = 40_000;
const NOT_FOUND = 'No page with that id exists, or you do not have access to it.';

const PAGE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'search_pages',
    description:
      'Full-text search of the wiki pages, the text inside attached files (PDF, Word, Excel, text) and database rows the current person can open. Each result has a kind (page, attachment or row), the page id to open, a title, the space name and a short matching snippet; files also give attachmentId and fileName, rows give rowId and databasePageId. Use this before answering questions about family information that might be written down in the wiki.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to search for.' },
        spaceId: {
          type: 'string',
          description: 'Optional space id to search within (from list_spaces).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_page',
    description:
      'Read one wiki page as Markdown, by page id (from search_pages or the current page). Returns the title, space and content.',
    input_schema: {
      type: 'object',
      properties: { pageId: { type: 'string' } },
      required: ['pageId'],
    },
  },
  {
    name: 'list_spaces',
    description: 'List the wiki spaces the current person belongs to, with ids.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_create_page',
    description:
      'Propose a new wiki page. Nothing is created until the person clicks Confirm in the chat, so after calling this tell them to review it and click Confirm. Use only when they ask you to make, write or save a page.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        spaceId: { type: 'string', description: 'Space id from list_spaces.' },
        parentPageId: {
          type: 'string',
          description: 'Optional page id to nest the new page under.',
        },
        title: { type: 'string' },
        markdown: { type: 'string', description: 'Page body in Markdown.' },
      },
      required: ['spaceId', 'title', 'markdown'],
    },
  },
  {
    name: 'propose_append_to_page',
    description:
      'Propose adding Markdown to the end of an existing page (usually the current page). Nothing changes until the person clicks Confirm, so tell them to review it and click Confirm.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        pageId: { type: 'string' },
        markdown: { type: 'string' },
      },
      required: ['pageId', 'markdown'],
    },
  },
];

export const AI_TOOLS: Anthropic.Tool[] = [...PAGE_TOOLS, ...DB_TOOLS, ...WATCH_TOOLS];

function str(v: unknown, max = 100_000): string | undefined {
  return typeof v === 'string' && v.trim() && v.length <= max ? v : undefined;
}

@Injectable()
export class AiToolsService {
  private readonly logger = new Logger('BoswellAiTools');

  constructor(
    private readonly searchService: SearchService,
    private readonly spaceMemberService: SpaceMemberService,
    private readonly pageAccessService: PageAccessService,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly pageRepo: PageRepo,
    private readonly spaceRepo: SpaceRepo,
    private readonly dbTools: AiTablesService,
    @Optional() readonly connectors?: AiConnectorsService, // BoswellOS connectors
    @Optional() private readonly boswellSearch?: BoswellSearchService,
    @Optional() private readonly watchTools?: AiWatchService,
  ) {}

  async run(name: string, input: any, user: User): Promise<ToolRunResult> {
    try {
      if (DB_TOOL_NAMES.has(name)) return await this.dbTools.run(name, input, user);
      if (CONNECTOR_TOOL_NAMES.has(name)) {
        return this.connectors ? await this.connectors.run(name, input, user) : { content: `Unknown tool ${name}`, isError: true, summary: 'Unknown tool' };
      }
      if (WATCH_TOOL_NAMES.has(name) && this.watchTools) return await this.watchTools.run(name, input, user);
      switch (name) {
        case 'search_pages':
          return await this.searchPages(input, user);
        case 'read_page':
          return await this.readPage(input, user);
        case 'list_spaces':
          return await this.listSpaces(user);
        case 'propose_create_page':
          return await this.proposeCreate(input, user);
        case 'propose_append_to_page':
          return await this.proposeAppend(input, user);
        default:
          return { content: `Unknown tool ${name}`, isError: true, summary: 'Unknown tool' };
      }
    } catch (err) {
      if (err instanceof ForbiddenException) {
        return { content: NOT_FOUND, isError: true, summary: 'No access' };
      }
      this.logger.warn(`tool ${name} failed: ${(err as Error)?.message}`);
      return { content: 'The tool failed. Try again or answer without it.', isError: true, summary: 'Tool failed' };
    }
  }

  /** BoswellOS connectors: the tool list for this person (connector tools only for the gated owner). */
  toolsFor(user: User): Anthropic.Tool[] {
    return [...AI_TOOLS, ...(this.connectors?.tools(user) ?? [])];
  }

  /** Loads a page only if `user` may view it; otherwise null. */
  async viewablePage(pageId: string, user: User, includeContent = true) {
    if (!str(pageId, 200)) return null;
    const page = await this.pageRepo.findById(pageId, {
      includeContent,
      includeSpace: true,
    });
    if (!page || page.deletedAt || page.workspaceId !== user.workspaceId) return null;
    try {
      await this.pageAccessService.validateCanView(page, user);
    } catch {
      return null;
    }
    return page;
  }

  pageMarkdown(page: { content?: unknown }): { markdown: string; truncated: boolean } {
    const md = page.content ? jsonToMarkdown(page.content) : '';
    if (md.length <= MAX_PAGE_CHARS) return { markdown: md, truncated: false };
    return { markdown: md.slice(0, MAX_PAGE_CHARS), truncated: true };
  }

  private async searchPages(input: any, user: User): Promise<ToolRunResult> {
    const query = str(input?.query, 200);
    if (!query) return { content: 'query is required', isError: true, summary: 'Bad search' };
    let spaceId = str(input?.spaceId, 100);
    if (spaceId) {
      const ability = await this.spaceAbility.createForUser(user, spaceId);
      if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) {
        return { content: 'No space with that id exists, or you do not have access to it.', isError: true, summary: 'No access to that space' };
      }
    } else {
      spaceId = undefined;
    }
    if (this.boswellSearch) {
      // pages, text inside files, and database rows
      return chatSearchResult(query, await this.boswellSearch.search(query, user, { spaceId, limit: 8 }));
    }
    const opts = { userId: user.id, workspaceId: user.workspaceId };
    let { items } = await this.searchService.searchPage(
      { query, spaceId, limit: 8 } as any,
      opts,
    );
    if (items.length === 0) {
      ({ items } = await this.searchService.searchPage(
        { query, spaceId, limit: 8, titleOnly: true } as any,
        opts,
      ));
    }
    const results = items.map((p: any) => ({
      pageId: p.id,
      title: p.title || 'Untitled',
      space: p.space?.name,
      snippet: (p.highlight ?? '').replace(/<\/?b>/g, '').slice(0, 300),
    }));
    return {
      content: JSON.stringify({ results }),
      summary: `Searched for "${query}": ${results.length} page${results.length === 1 ? '' : 's'}`,
    };
  }

  private async readPage(input: any, user: User): Promise<ToolRunResult> {
    const page = await this.viewablePage(input?.pageId, user);
    if (!page) return { content: NOT_FOUND, isError: true, summary: 'Page not available' };
    const { markdown, truncated } = this.pageMarkdown(page);
    const space = (page as any).space;
    return {
      content: JSON.stringify({
        pageId: page.id,
        title: page.title || 'Untitled',
        space: space?.name,
        markdown,
        ...(truncated ? { note: `Only the first ${MAX_PAGE_CHARS} characters are included.` } : {}),
      }),
      summary: `Read "${page.title || 'Untitled'}"`,
    };
  }

  private async listSpaces(user: User): Promise<ToolRunResult> {
    const res: any = await this.spaceMemberService.getUserSpaces(user.id, {
      limit: 100,
    } as any);
    const spaces = (res?.items ?? []).map((s: any) => ({
      spaceId: s.id,
      name: s.name,
      description: s.description || undefined,
    }));
    return { content: JSON.stringify({ spaces }), summary: `Listed ${spaces.length} spaces` };
  }

  private async proposeCreate(input: any, user: User): Promise<ToolRunResult> {
    const spaceId = str(input?.spaceId, 100);
    const title = str(input?.title, 500);
    const markdown = str(input?.markdown);
    if (!spaceId || !title || !markdown) {
      return { content: 'spaceId, title and markdown are required', isError: true, summary: 'Incomplete proposal' };
    }
    const space = await this.spaceRepo.findById(spaceId, user.workspaceId).catch(() => null);
    const readable =
      space &&
      (await this.spaceAbility.createForUser(user, space.id)).can(
        SpaceCaslAction.Read,
        SpaceCaslSubject.Page,
      );
    if (!readable) {
      return { content: 'No space with that id exists, or you do not have access to it.', isError: true, summary: 'No access to that space' };
    }
    let parentPageId: string | null = null;
    if (str(input?.parentPageId, 200)) {
      const parent = await this.viewablePage(input.parentPageId, user, false);
      if (!parent || parent.spaceId !== space.id) {
        return { content: 'Parent page not found in that space.', isError: true, summary: 'Parent page not found' };
      }
      await this.pageAccessService.validateCanEdit(parent, user);
      parentPageId = parent.id;
    } else {
      const ability = await this.spaceAbility.createForUser(user, space.id);
      if (ability.cannot(SpaceCaslAction.Create, SpaceCaslSubject.Page)) {
        return { content: 'You cannot create pages in that space.', isError: true, summary: 'No permission to create there' };
      }
    }
    const action: PendingAction = {
      id: randomUUID(),
      type: 'create_page',
      status: 'pending',
      spaceId: space.id,
      spaceName: space.name,
      parentPageId,
      title,
      markdown,
    };
    return {
      content:
        'Shown to the person as a proposal with a Confirm button. The page has NOT been created yet; ask them to review it and click Confirm.',
      summary: `Proposed new page "${title}"`,
      action,
    };
  }

  private async proposeAppend(input: any, user: User): Promise<ToolRunResult> {
    const markdown = str(input?.markdown);
    if (!markdown) return { content: 'markdown is required', isError: true, summary: 'Incomplete proposal' };
    const page = await this.viewablePage(input?.pageId, user, false);
    if (!page) return { content: NOT_FOUND, isError: true, summary: 'Page not available' };
    await this.pageAccessService.validateCanEdit(page, user);
    const action: PendingAction = {
      id: randomUUID(),
      type: 'append_to_page',
      status: 'pending',
      pageId: page.id,
      pageTitle: page.title || 'Untitled',
      markdown,
    };
    return {
      content:
        'Shown to the person as a proposal with a Confirm button. The page has NOT changed yet; ask them to review it and click Confirm.',
      summary: `Proposed an addition to "${page.title || 'Untitled'}"`,
      action,
    };
  }
}
