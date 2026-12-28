// BoswellOS connectors (AGPL-3.0). If the change tables are not there (the
// startup migration could not run), answer 503 instead of a raw database error.
import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ChangeStore } from './changes.store';

@Injectable()
export class ChangesReadyGuard implements CanActivate {
  private ready = false;
  constructor(private readonly store: ChangeStore) {}

  async canActivate(): Promise<boolean> {
    if (this.ready) return true;
    let ok = false;
    try {
      ok = await this.store.isReady();
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new ServiceUnavailableException(
        'The change feed is not ready yet: the BoswellOS migration has not finished. Try again in a minute.',
      );
    }
    this.ready = true;
    return true;
  }
}
