// BoswellOS page sharing (AGPL-3.0). Guests: people outside the workspace who
// can open exactly one page. See docs/boswell/guests-contract.md.
import { Module } from '@nestjs/common';
import { TokenModule } from '../../core/auth/token.module';
import { ShareModule } from '../../core/share/share.module';
import { GuestAccessModule } from './guest-access.module';
import { GuestAuthService } from './guest-auth.service';
import { GuestCommentsService } from './guest-comments.service';
import { GuestController } from './guest.controller';
import { GuestGuard } from './guest.guard';
import { GuestHeadersInterceptor } from './guest.interceptor';
import { GuestMailService } from './guest-mail.service';
import { GuestRepo } from './guest.repo';
import { PageGuestsController } from './page-guests.controller';
import { PageGuestsService } from './page-guests.service';
import { GuestCommentNames } from './guest-comment-names';

@Module({
  imports: [GuestAccessModule, TokenModule, ShareModule],
  controllers: [GuestController, PageGuestsController],
  providers: [
    GuestRepo,
    GuestAuthService,
    GuestCommentsService,
    GuestMailService,
    PageGuestsService,
    GuestGuard,
    GuestHeadersInterceptor,
    GuestCommentNames,
  ],
  exports: [GuestRepo, GuestCommentNames],
})
export class BoswellGuestsModule {}
