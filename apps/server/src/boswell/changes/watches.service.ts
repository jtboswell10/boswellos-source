// BoswellOS connectors (AGPL-3.0). Watches: "when this page or database
// changes, this bot does that". The owner or an admin sets them, or the bot
// key. A watch is never deleted, only switched off.
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isConnectorOwner } from './connector-owner';
import { ChangeAccess } from './change-access.service';
import { ChangeStore } from './changes.store';
import {
  ChangeValidationError,
  MAX_WATCHES,
  UUID_RE,
  WatchRecord,
  validateWatchInput,
} from './changes.types';

export interface WatchCaller {
  id: string;
  workspaceId: string;
  role?: string | null;
  email?: string | null;
  /** True when the request used a bot (API) key. */
  isBotKey?: boolean;
}

/**
 * Who may touch watches at all: the connector owner (a signed-in owner whose
 * email is in BOSWELL_CONNECTOR_USERS) and the bot key. Admins and other
 * owners may not.
 */
export function canManageWatches(caller: Pick<WatchCaller, 'role' | 'email' | 'isBotKey'>): boolean {
  return caller.isBotKey === true || isConnectorOwner(caller);
}

/**
 * Who may create, change or remove a watch of this actor. A watch for Ammon is
 * the connector owner's alone (Ammon treats the instruction as the owner's own).
 * The bot key may only handle Grok watches.
 */
export function canWriteWatch(caller: Pick<WatchCaller, 'role' | 'email' | 'isBotKey'>, actor: string): boolean {
  if (isConnectorOwner(caller)) return true;
  return caller.isBotKey === true && actor === 'grok';
}

@Injectable()
export class WatchesService {
  constructor(
    private readonly store: ChangeStore,
    private readonly access: ChangeAccess,
  ) {}

  private assertAllowed(caller: WatchCaller) {
    if (!canManageWatches(caller)) {
      throw new ForbiddenException('Only the connector owner or the bot key can manage watches.');
    }
  }

  private assertCanWrite(caller: WatchCaller, actor: string) {
    if (!canWriteWatch(caller, actor)) {
      throw new ForbiddenException(
        actor === 'ammon'
          ? 'Only the connector owner can create or change a watch for Ammon.'
          : 'This caller cannot change that watch.',
      );
    }
  }

  private requireId(id: unknown): string {
    const v = typeof id === 'string' ? id.trim().toLowerCase() : '';
    if (!UUID_RE.test(v)) throw new BadRequestException('id must be a watch id');
    return v;
  }

  async list(caller: WatchCaller): Promise<WatchRecord[]> {
    this.assertAllowed(caller);
    return this.store.listWatches(caller.workspaceId);
  }

  /** The caller must be able to view the page it wants to watch. */
  async assertCanWatchPage(caller: WatchCaller, pageId: string) {
    const [page] = await this.store.pageBriefs([pageId]);
    if (!page || page.workspaceId !== caller.workspaceId || page.deletedAt) {
      throw new NotFoundException('No page with that id exists, or you do not have access to it.');
    }
    const spaces = await this.access.allowedSpaceIds(caller.id);
    const ok = await this.access.viewablePageIds(caller.id, [{ pageId: page.id, spaceId: page.spaceId }], spaces);
    if (!ok.has(page.id)) {
      throw new NotFoundException('No page with that id exists, or you do not have access to it.');
    }
    return page;
  }

  /** Create a watch, or change one when `id` is given. */
  async set(caller: WatchCaller, raw: unknown): Promise<WatchRecord> {
    this.assertAllowed(caller);
    let input;
    try {
      input = validateWatchInput(raw);
    } catch (err) {
      if (err instanceof ChangeValidationError) throw new BadRequestException(err.message);
      throw err;
    }
    // The new values and, for a change, the existing watch, must both be the caller's to write.
    this.assertCanWrite(caller, input.actor);
    const existing = input.id ? await this.store.getWatch(caller.workspaceId, input.id) : null;
    if (input.id) {
      if (!existing) throw new NotFoundException('No watch with that id.');
      this.assertCanWrite(caller, existing.actor);
    }
    const page = await this.assertCanWatchPage(caller, input.targetPageId);
    const fields = {
      targetPageId: page.id,
      kinds: input.kinds,
      instruction: input.instruction,
      actor: input.actor,
      active: input.active,
    };

    if (input.id) {
      await this.store.updateWatch(caller.workspaceId, input.id, fields);
      return (await this.store.getWatch(caller.workspaceId, input.id))!;
    }

    if ((await this.store.countWatches(caller.workspaceId)) >= MAX_WATCHES) {
      throw new BadRequestException(`At most ${MAX_WATCHES} watches. Switch some off first, or change an existing one.`);
    }
    // A new watch starts at "now": it reacts to what happens next, not to history.
    const lastSeq = await this.store.maxSeq(caller.workspaceId);
    const id = await this.store.insertWatch({
      workspaceId: caller.workspaceId,
      ...fields,
      lastSeq,
      createdBy: caller.id,
    });
    return (await this.store.getWatch(caller.workspaceId, id))!;
  }

  /** Switches a watch off. Deletes nothing. */
  async remove(caller: WatchCaller, id: unknown): Promise<WatchRecord> {
    this.assertAllowed(caller);
    const wid = this.requireId(id);
    const existing = await this.store.getWatch(caller.workspaceId, wid);
    if (!existing) throw new NotFoundException('No watch with that id.');
    this.assertCanWrite(caller, existing.actor);
    if (!(await this.store.setWatchActive(caller.workspaceId, wid, false))) {
      throw new NotFoundException('No watch with that id.');
    }
    return (await this.store.getWatch(caller.workspaceId, wid))!;
  }

  /** Marks changes up to `seq` as handled. last_seq never goes backwards, and never past the newest change. */
  async ack(caller: WatchCaller, id: unknown, seq: unknown): Promise<WatchRecord> {
    this.assertAllowed(caller);
    const wid = this.requireId(id);
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
      throw new BadRequestException('seq must be a whole number, 0 or more');
    }
    const newest = await this.store.maxSeq(caller.workspaceId);
    if (seq > newest) throw new BadRequestException('seq is beyond the newest change');
    if (!(await this.store.ackWatch(caller.workspaceId, wid, seq))) {
      throw new NotFoundException('No watch with that id.');
    }
    return (await this.store.getWatch(caller.workspaceId, wid))!;
  }
}
