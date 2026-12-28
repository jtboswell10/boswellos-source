import { UnauthorizedException } from '@nestjs/common';
import { ApiKeyService, isExpired, normalizeScopes } from './api-key.service';

function makeDb(row: any) {
  const updates: any[] = [];
  const chain: any = {
    selectFrom: () => chain,
    select: () => chain,
    where: () => chain,
    executeTakeFirst: async () => row,
    updateTable: () => chain,
    set: (v: any) => {
      updates.push(v);
      return chain;
    },
    execute: async () => undefined,
  };
  return { db: chain, updates };
}

const payload = {
  sub: 'user-1',
  workspaceId: 'ws-1',
  apiKeyId: 'key-1',
  type: 'api_key' as const,
};

const goodKey = {
  id: 'key-1',
  name: 'Claude',
  creatorId: 'user-1',
  workspaceId: 'ws-1',
  expiresAt: null,
  deletedAt: null,
  scopes: ['read'],
};

function service(row: any, user: any = { id: 'user-1', name: 'Claude (bot)' }) {
  const { db, updates } = makeDb(row);
  const userRepo = { findById: jest.fn().mockResolvedValue(user) };
  const workspaceRepo = { findById: jest.fn().mockResolvedValue({ id: 'ws-1' }) };
  const svc = new ApiKeyService(db as any, userRepo as any, workspaceRepo as any);
  return { svc, updates, userRepo };
}

describe('BoswellOS ApiKeyService', () => {
  it('normalizes scopes from arrays and JSON strings', () => {
    expect(normalizeScopes(['read', 'write', 'admin'])).toEqual(['read', 'write']);
    expect(normalizeScopes('["read"]')).toEqual(['read']);
    expect(normalizeScopes(null)).toEqual([]);
  });

  it('detects expiry', () => {
    expect(isExpired(null)).toBe(false);
    expect(isExpired(new Date(Date.now() - 1000))).toBe(true);
    expect(isExpired(new Date(Date.now() + 60_000))).toBe(false);
  });

  it('returns user, workspace and apiKey for a valid key and touches last_used_at once', async () => {
    const { svc, updates } = service(goodKey);
    const res = await svc.validateApiKey(payload);
    expect(res.user.id).toBe('user-1');
    expect(res.workspace.id).toBe('ws-1');
    expect(res.apiKey).toEqual({ id: 'key-1', name: 'Claude', scopes: ['read'] });
    await svc.validateApiKey(payload);
    expect(updates.length).toBe(1);
  });

  it.each([
    ['missing', null],
    ['revoked', { ...goodKey, deletedAt: new Date() }],
    ['expired', { ...goodKey, expiresAt: new Date(Date.now() - 1000) }],
    ['other workspace', { ...goodKey, workspaceId: 'ws-2' }],
    ['other owner', { ...goodKey, creatorId: 'user-2' }],
  ])('rejects a %s key', async (_label, row) => {
    const { svc } = service(row);
    await expect(svc.validateApiKey(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a deactivated bot user', async () => {
    const { svc } = service(goodKey, { id: 'user-1', deactivatedAt: new Date() });
    await expect(svc.validateApiKey(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
