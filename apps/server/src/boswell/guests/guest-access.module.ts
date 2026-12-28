// BoswellOS page sharing (AGPL-3.0).
import { Module } from '@nestjs/common';
import { GuestAccessService } from './guest-access.service';

// Kept apart from GuestsModule so the collaboration module can import it alone.
@Module({
  providers: [GuestAccessService],
  exports: [GuestAccessService],
})
export class GuestAccessModule {}
