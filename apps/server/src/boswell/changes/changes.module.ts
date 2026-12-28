// BoswellOS connectors (AGPL-3.0). The change feed: log, hooks, queries, watches.
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ChangeAccess } from './change-access.service';
import { ChangeCaptureInterceptor } from './change-capture.interceptor';
import { ChangeEventsListener } from './change-events.listener';
import { ChangeLogService } from './change-log.service';
import { ChangesController } from './changes.controller';
import { ChangesQueryService } from './changes-query.service';
import { ChangesReadyGuard } from './changes-ready.guard';
import { ChangeStore } from './changes.store';
import { WatchesService } from './watches.service';

@Module({
  controllers: [ChangesController],
  providers: [
    ChangeStore,
    ChangeAccess,
    ChangeLogService,
    ChangeEventsListener,
    ChangesQueryService,
    ChangesReadyGuard,
    WatchesService,
    { provide: APP_INTERCEPTOR, useClass: ChangeCaptureInterceptor },
  ],
  exports: [ChangeLogService, WatchesService],
})
export class BoswellChangesModule {}
