// BoswellOS page templates (AGPL-3.0).
import { parseDocumentJson } from '../../collaboration/collaboration.util';
import { findStarter, isStarterId, listStarters } from './starters';

describe('built-in starters', () => {
  it('are the four we promised, with starter: ids', () => {
    expect(listStarters().map((s) => s.title)).toEqual([
      'Meeting notes',
      'Project plan',
      'Weekly plan',
      'Decision',
    ]);
    for (const s of listStarters()) {
      expect(s.id.startsWith('starter:')).toBe(true);
      expect(findStarter(s.id)).toBe(s);
    }
  });

  it.each(listStarters().map((s) => [s.title, s]))('%s is a valid document in plain English', (_t, s: any) => {
    expect(() => parseDocumentJson(s.content)).not.toThrow();
    expect(s.content.type).toBe('doc');
    const everything = JSON.stringify(s);
    expect(everything).not.toMatch(/—|–/);
  });

  it('knows a starter id from any other', () => {
    expect(isStarterId('starter:decision')).toBe(true);
    expect(isStarterId('0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d5e6f')).toBe(false);
    expect(findStarter('starter:nope')).toBeUndefined();
    expect(findStarter('Decision')).toBeUndefined();
  });
});
