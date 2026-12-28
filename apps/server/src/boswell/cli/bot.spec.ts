import { botEmail, parseArgs, parseScopes } from './bot';

describe('BoswellOS bot CLI helpers', () => {
  it('parses args', () => {
    expect(parseArgs(['create', '--name', 'Claude', '--json'])).toEqual({
      cmd: 'create',
      args: { name: 'Claude', json: true },
    });
  });
  it('parses scopes; write implies read', () => {
    expect(parseScopes(undefined)).toEqual(['read', 'write']);
    expect(parseScopes('read')).toEqual(['read']);
    expect(parseScopes('write')).toEqual(['read', 'write']);
    expect(() => parseScopes('admin')).toThrow();
  });
  it('builds bot emails', () => {
    expect(botEmail('Claude')).toBe('claude-bot@bots.boswellos.local');
    expect(botEmail('Grok Bot!')).toBe('grok-bot-bot@bots.boswellos.local');
  });
});
