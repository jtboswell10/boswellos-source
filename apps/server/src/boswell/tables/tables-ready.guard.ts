// BoswellOS databases (AGPL-3.0).
// The routes need base_rows.boswell_page_id, added by a BoswellOS migration
// that runs at startup. If that migration could not run (for example it was
// kept waiting on a lock until every retry failed), answer with a clear 503
// instead of a raw database error.
import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { TablesRepo } from './tables.repo';

@Injectable()
export class TablesReadyGuard implements CanActivate {
  constructor(private readonly repo: TablesRepo) {}

  async canActivate(): Promise<boolean> {
    let ready = false;
    try {
      ready = await this.repo.isReady();
    } catch {
      ready = false;
    }
    if (!ready) {
      throw new ServiceUnavailableException(
        'Databases are not ready yet: the BoswellOS database migration has not finished. Try again in a minute.',
      );
    }
    return true;
  }
}
