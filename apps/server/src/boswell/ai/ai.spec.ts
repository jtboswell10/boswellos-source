// BoswellOS AI panel (AGPL-3.0). Unit tests: pricing, budget months and the
// rule that tools never return a page the person cannot open.
import { ForbiddenException } from '@nestjs/common';
import { costUsd, AI_MODELS } from './ai-pricing.config';
import { budgetWindow, zonedMonthStart } from './budget-window';
import { AiToolsService } from './ai-tools.service';
import { AiCapReachedError } from './ai-budget.service';

describe('ai pricing', () => {
  it('prices Haiku at $0.10 / $0.50 per MTok', () => {
    expect(costUsd(AI_MODELS.haiku.id, { inputTokens: 100_000, outputTokens: 0 })).toBeCloseTo(0.01, 6);
    expect(costUsd(AI_MODELS.haiku.id, { inputTokens: 0, outputTokens: 1_000_000 })).toBeCloseTo(0.5);
  });

  it('uses the long-prompt rate card above 100K prompt tokens', () => {
    expect(costUsd(AI_MODELS.haiku.id, { inputTokens: 200_000, outputTokens: 1000 })).toBeCloseTo(
      (200_000 * 0.5 + 1000 * 2.5) / 1e6,
    );
  });

  it('prices Sonnet and cache tokens', () => {
    expect(
      costUsd(AI_MODELS.sonnet.id, {
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 10_000,
        cacheWriteTokens: 2000,
      }),
    ).toBeCloseTo((1000 * 2 + 500 * 10 + 10_000 * 2 * 0.1 + 2000 * 2 * 1.25) / 1e6);
  });

  it('refuses unknown models', () => {
    expect(() => costUsd('gpt-x', { inputTokens: 1, outputTokens: 1 })).toThrow();
  });
});

describe('budget window (America/Chicago)', () => {
  it('starts months at local midnight across DST', () => {
    // Nov 1 2026 00:00 CDT (UTC-5); Dec 1 2026 00:00 CST (UTC-6)
    expect(zonedMonthStart(2026, 10).toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(zonedMonthStart(2026, 11).toISOString()).toBe('2026-12-01T06:00:00.000Z');
  });

  it('treats late evening on the last day as the old month', () => {
    // 11:30pm Central on Nov 30 is 05:30Z Dec 1
    const w = budgetWindow(new Date('2026-12-01T05:30:00Z'));
    expect(w.label).toBe('2026-11');
    expect(w.end.toISOString()).toBe('2026-12-01T06:00:00.000Z');
  });

  it('rolls the year and computes last month', () => {
    const now = new Date('2027-01-15T12:00:00Z');
    expect(budgetWindow(now).label).toBe('2027-01');
    const prev = budgetWindow(now, -1);
    expect(prev.label).toBe('2026-12');
    expect(prev.end.toISOString()).toBe('2027-01-01T06:00:00.000Z');
  });

  it('cap message names the reset time in Central', () => {
    const e = new AiCapReachedError('user', 10.01, 10, new Date('2027-01-01T06:00:00Z'));
    expect(e.message).toContain('January 1');
    expect(e.message).toContain('Central');
  });
});

describe('AiToolsService permissions', () => {
  const user: any = { id: 'u-member', workspaceId: 'ws1', name: 'Eve' };
  const privatePage: any = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Secret plans',
    workspaceId: 'ws1',
    spaceId: 'private-space',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'SECRET-WORD' }] }] },
  };

  function make(canView: boolean) {
    const pageAccess = {
      validateCanView: jest.fn(async () => {
        if (!canView) throw new ForbiddenException();
      }),
      validateCanEdit: jest.fn(async () => {
        if (!canView) throw new ForbiddenException();
      }),
    };
    const ability = { can: () => canView, cannot: () => !canView };
    const search = { searchPage: jest.fn(async () => ({ items: [] })) };
    const svc = new AiToolsService(
      search as any,
      { getUserSpaces: jest.fn(async () => ({ items: [] })) } as any,
      pageAccess as any,
      { createForUser: jest.fn(async () => ability) } as any,
      { findById: jest.fn(async () => privatePage) } as any,
      { findById: jest.fn(async () => ({ id: 'private-space', name: 'Private' })) } as any,
      { run: jest.fn() } as any, // database tools: tested in ai-tables.spec.ts
    );
    return { svc, pageAccess, search };
  }

  it('read_page returns nothing from a page the person cannot open', async () => {
    const { svc, pageAccess } = make(false);
    const r = await svc.run('read_page', { pageId: privatePage.id }, user);
    expect(pageAccess.validateCanView).toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(r.content).not.toContain('SECRET');
    expect(r.content).not.toContain('Secret plans');
  });

  it('read_page returns markdown when the person can open it', async () => {
    const { svc } = make(true);
    const r = await svc.run('read_page', { pageId: privatePage.id }, user);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('SECRET-WORD');
  });

  it('search_pages inside a space the person is not in is refused before searching', async () => {
    const { svc, search } = make(false);
    const r = await svc.run('search_pages', { query: 'secret', spaceId: 'private-space' }, user);
    expect(r.isError).toBe(true);
    expect(search.searchPage).not.toHaveBeenCalled();
  });

  it('search_pages always searches as the signed-in user', async () => {
    const { svc, search } = make(true);
    await svc.run('search_pages', { query: 'secret' }, user);
    expect(search.searchPage).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'secret' }),
      { userId: 'u-member', workspaceId: 'ws1' },
    );
  });

  it('proposals never reveal or touch pages without access', async () => {
    const { svc } = make(false);
    const r = await svc.run('propose_append_to_page', { pageId: privatePage.id, markdown: 'hi' }, user);
    expect(r.isError).toBe(true);
    expect(r.action).toBeUndefined();
    const c = await svc.run('propose_create_page', { spaceId: 'private-space', title: 't', markdown: 'm' }, user);
    expect(c.isError).toBe(true);
    expect(c.action).toBeUndefined();
  });

  it('pages from another workspace are never returned', async () => {
    const { svc } = make(true);
    const r = await svc.run('read_page', { pageId: privatePage.id }, { ...user, workspaceId: 'other' });
    expect(r.isError).toBe(true);
    expect(r.content).not.toContain('SECRET');
  });
});
