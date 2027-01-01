// BoswellOS custom features (AGPL-3.0). Everything family-specific lives in
// this folder so upstream Docmost merges stay simple.
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PageModule } from '../core/page/page.module';
import { ApiKeyService } from './api-key/api-key.service';
import { BotWriteLogService } from './bot-guard/bot-write-log.service';
import { BotWriteInterceptor } from './bot-guard/bot-write.interceptor';
import { BoswellMigrationService } from './boswell-migration.service';
import { CheckpointController } from './checkpoint/checkpoint.controller';
import { BoswellChangesModule } from './changes/changes.module';
import { BoswellLayoutModule } from './layout/layout.module';

@Module({
  imports: [PageModule, BoswellChangesModule, BoswellLayoutModule],
  controllers: [CheckpointController],
  providers: [
    ApiKeyService,
    BotWriteLogService,
    BoswellMigrationService,
    { provide: APP_INTERCEPTOR, useClass: BotWriteInterceptor },
  ],
  exports: [ApiKeyService],
})
export class BoswellModule {}
