// BoswellOS databases (AGPL-3.0).
import { ServiceUnavailableException } from '@nestjs/common';
import { TablesReadyGuard } from './tables-ready.guard';

describe('TablesReadyGuard', () => {
  it('lets requests through once the migration has run', async () => {
    const g = new TablesReadyGuard({ isReady: async () => true } as any);
    await expect(g.canActivate()).resolves.toBe(true);
  });

  it('answers 503 with a clear message while the migration has not run, and never caches that', async () => {
    let ready = false;
    const g = new TablesReadyGuard({ isReady: async () => ready } as any);
    await expect(g.canActivate()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(g.canActivate()).rejects.toThrow(/not ready/);
    ready = true;
    await expect(g.canActivate()).resolves.toBe(true);
  });

  it('a failing readiness query is a 503 too, not a 500', async () => {
    const g = new TablesReadyGuard({ isReady: async () => { throw new Error('db down'); } } as any);
    await expect(g.canActivate()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
