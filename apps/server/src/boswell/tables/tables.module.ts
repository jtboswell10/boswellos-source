// BoswellOS databases (AGPL-3.0). Notion-style tables on pages.
import { Module } from '@nestjs/common';
import { PageModule } from '../../core/page/page.module';
import { TablesController } from './tables.controller';
import { TablesRepo } from './tables.repo';
import { TablesService } from './tables.service';
import { BoswellChangesModule } from '../changes/changes.module';

@Module({
  imports: [PageModule, BoswellChangesModule],
  controllers: [TablesController],
  providers: [TablesRepo, TablesService],
  exports: [TablesService],
})
export class BoswellTablesModule {}
