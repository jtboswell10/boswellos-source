// BoswellOS AI panel (AGPL-3.0). Our own AI chat, independent of upstream's
// license-gated AI features. Everything lives in this folder.
import { Module } from '@nestjs/common';
import { PageModule } from '../../core/page/page.module';
import { SearchModule } from '../../core/search/search.module';
import { SpaceModule } from '../../core/space/space.module';
import { AiController } from './ai.controller';
import { AiChatService } from './ai-chat.service';
import { AiWriteService } from './ai-write.service';
import { AiBudgetService } from './ai-budget.service';
import { BoswellTablesModule } from '../tables/tables.module';
import { AiTablesService } from './ai-tables.service';
import { AiToolsService } from './ai-tools.service';
import { AiMigrationService } from './ai-migrations';
import { AiConnectorsService } from './ai-connectors.service';
import { AiConnectorsController } from './ai-connectors.controller';
import { AiWatchService } from './ai-watch.service';
import { BoswellChangesModule } from '../changes/changes.module';

@Module({
  imports: [PageModule, SearchModule, SpaceModule, BoswellTablesModule, BoswellChangesModule],
  controllers: [AiController, AiConnectorsController],
  providers: [AiMigrationService, AiBudgetService, AiTablesService, AiConnectorsService, AiWatchService, AiToolsService, AiChatService, AiWriteService],
})
export class BoswellAiModule {}
