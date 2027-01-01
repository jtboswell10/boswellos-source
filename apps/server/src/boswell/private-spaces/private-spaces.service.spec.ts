import { PrivateSpacesService } from './private-spaces.service';

const user = { id: 'u1' } as any;
const ws = { id: 'w1' } as any;
const row = (over = {}) => ({ id: 's1', name: 'My private space', slug: 'privateab', creatorId: 'u1', ...over });

function build(over: { found?: any[]; trashed?: any; create?: jest.Mock } = {}) {
  const found = [...(over.found ?? [undefined])];
  const repo = {
    findPersonalSpace: jest.fn(async () => found.shift()),
    findTrashedPersonalSpace: jest.fn(async () => over.trashed),
  };
  const spaces = { createSpace: over.create ?? jest.fn(async () => row()) };
  return { service: new PrivateSpacesService(repo as any, spaces as any), spaces };
}

describe('PrivateSpacesService', () => {
  it('makes one marked personal for someone who has none', async () => {
    const { service, spaces } = build();
    expect(await service.ensure(user, ws)).toEqual({
      space: { id: 's1', name: 'My private space', slug: 'privateab' },
      created: true,
    });
    const [who, wsId, dto, , options] = spaces.createSpace.mock.calls[0] as any[];
    expect([who, wsId, options]).toEqual([user, 'w1', { isPersonal: true }]);
    expect(dto.name).toBe('My private space');
    expect(dto.slug).toMatch(/^private[0-9a-f]{10}$/);
  });

  it('returns the one they have', async () => {
    const { service, spaces } = build({ found: [row({ name: 'Mine' })] });
    expect((await service.ensure(user, ws)).space?.name).toBe('Mine');
    expect(spaces.createSpace).not.toHaveBeenCalled();
  });

  it('does not make another when theirs is in the trash', async () => {
    const { service, spaces } = build({ trashed: row() });
    expect(await service.ensure(user, ws)).toEqual({ space: null, created: false });
    expect(spaces.createSpace).not.toHaveBeenCalled();
  });

  it('uses the winner when two tabs ask at once, and passes on other errors', async () => {
    const clash = Object.assign(new Error('dup'), { constraint_name: 'spaces_personal_creator_unique' });
    const a = build({ found: [undefined, row()], create: jest.fn().mockRejectedValue(clash) });
    expect(await a.service.ensure(user, ws)).toMatchObject({ space: { id: 's1' }, created: false });
    const b = build({ create: jest.fn().mockRejectedValue(new Error('down')) });
    await expect(b.service.ensure(user, ws)).rejects.toThrow('down');
  });
});
