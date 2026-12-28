// BoswellOS page sharing (AGPL-3.0).
import { GuestContext } from './guest.types';

/** A guest may read a file only when it was uploaded to their page, in their workspace. */
export function guestMayReadAttachment(
  attachment:
    | {
        pageId?: string | null;
        workspaceId?: string | null;
        deletedAt?: Date | string | null;
        aiChatId?: string | null;
        templateId?: string | null;
      }
    | null
    | undefined,
  guest: Pick<GuestContext, 'pageId' | 'workspaceId'>,
): boolean {
  return (
    !!attachment &&
    !!attachment.pageId &&
    attachment.pageId === guest.pageId &&
    attachment.workspaceId === guest.workspaceId &&
    !attachment.deletedAt &&
    !attachment.aiChatId &&
    !attachment.templateId
  );
}
