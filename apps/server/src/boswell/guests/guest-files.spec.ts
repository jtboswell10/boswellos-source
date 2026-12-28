// BoswellOS page sharing (AGPL-3.0).
import { guestMayReadAttachment } from './guest-files';

const guest = { pageId: 'page-1', workspaceId: 'ws-1' };
const file = { pageId: 'page-1', workspaceId: 'ws-1', deletedAt: null, aiChatId: null, templateId: null };

describe('guestMayReadAttachment', () => {
  it('allows a file of the guest page in the guest workspace', () => {
    expect(guestMayReadAttachment(file, guest)).toBe(true);
  });
  it('refuses a file of another page', () => {
    expect(guestMayReadAttachment({ ...file, pageId: 'page-2' }, guest)).toBe(false);
  });
  it('refuses a file of another workspace', () => {
    expect(guestMayReadAttachment({ ...file, workspaceId: 'ws-2' }, guest)).toBe(false);
  });
  it('refuses files with no page, chat files, template files and deleted files', () => {
    expect(guestMayReadAttachment({ ...file, pageId: null }, guest)).toBe(false);
    expect(guestMayReadAttachment({ ...file, aiChatId: 'chat' }, guest)).toBe(false);
    expect(guestMayReadAttachment({ ...file, templateId: 't' }, guest)).toBe(false);
    expect(guestMayReadAttachment({ ...file, deletedAt: new Date() }, guest)).toBe(false);
  });
  it('refuses a missing file', () => {
    expect(guestMayReadAttachment(undefined, guest)).toBe(false);
    expect(guestMayReadAttachment(null, guest)).toBe(false);
  });
});
