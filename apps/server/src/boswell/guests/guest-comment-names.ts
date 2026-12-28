// BoswellOS page sharing (AGPL-3.0).
// Adds `guestName` to staff comment lists. Never allowed to break the list:
// if the guest table is missing (migrations not run yet) it adds nothing.
import { Injectable, Logger } from '@nestjs/common';
import { GuestRepo } from './guest.repo';

@Injectable()
export class GuestCommentNames {
  private readonly logger = new Logger(GuestCommentNames.name);

  constructor(private readonly repo: GuestRepo) {}

  async annotate<T extends { items?: any[] }>(result: T): Promise<T> {
    try {
      const items = result?.items;
      if (!Array.isArray(items) || items.length === 0) return result;
      const ids = items.filter((c) => c && !c.creatorId).map((c) => c.id);
      if (ids.length === 0) return result;
      const names = await this.repo.guestNames(ids);
      for (const c of items) {
        const name = names.get(c.id);
        if (name) c.guestName = name;
      }
    } catch {
      this.logger.warn('Could not read guest comment names');
    }
    return result;
  }
}
