// BoswellOS connectors (AGPL-3.0). Hears the app's own "page created" event
// (pages made by the editor, the chat, imports, duplicates and database row
// pages all emit it) and notes it in the change feed. Database pages are left
// to the database code, which notes them as database.created with the actor.
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EventName } from '../../common/events/event.contants';
import { ChangeLogService } from './change-log.service';
import { ChangeStore } from './changes.store';
import { RequestActor, currentRequestActor } from './request-actor';

const MAX_PAGES_PER_EVENT = 1000;

@Injectable()
export class ChangeEventsListener {
  private readonly logger = new Logger('BoswellChanges');
  /**
   * The event can fire inside the transaction that creates the page, before it
   * is visible to other connections. Wait a moment before looking it up.
   */
  lookupDelayMs = 1000;

  constructor(
    private readonly changes: ChangeLogService,
    private readonly store: ChangeStore,
  ) {}

  @OnEvent(EventName.PAGE_CREATED)
  handlePageCreated(event: { pageIds?: string[]; workspaceId?: string }) {
    try {
      const ids = (event?.pageIds ?? []).slice(0, MAX_PAGES_PER_EVENT);
      if (!ids.length) return;
      // Read now: the timer below runs outside the request.
      const actor = currentRequestActor();
      const run = () => void this.recordCreated(ids, event?.workspaceId, actor);
      if (this.lookupDelayMs <= 0) return run();
      const t = setTimeout(run, this.lookupDelayMs);
      t.unref?.();
    } catch {
      // never disturb the page that was just created
    }
  }

  async recordCreated(pageIds: string[], workspaceId?: string, actor?: RequestActor): Promise<void> {
    try {
      const pages = await this.store.pageBriefs(pageIds);
      this.changes.recordMany(
        pages
          .filter((p) => !p.isBase && !p.deletedAt && (!workspaceId || p.workspaceId === workspaceId))
          .map((p) => ({
            workspaceId: p.workspaceId,
            spaceId: p.spaceId,
            kind: 'page.created' as const,
            pageId: p.id,
            actorId: p.creatorId,
            // Known for certain when the request that made the page is ours; else looked up.
            actorIsBot: actor && actor.userId === p.creatorId ? actor.isBot : undefined,
            title: p.title,
            detail: p.parentPageId ? { parentPageId: p.parentPageId } : null,
          })),
      );
    } catch (err) {
      this.logger.warn(`could not note created pages: ${(err as Error)?.message}`);
    }
  }
}
