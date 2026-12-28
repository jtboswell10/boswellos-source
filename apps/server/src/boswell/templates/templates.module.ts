// BoswellOS page templates (AGPL-3.0). See docs/boswell/templates-contract.md.
import { Module } from '@nestjs/common';
import { PageModule } from '../../core/page/page.module';
import { TransclusionModule } from '../../core/page/transclusion/transclusion.module';
import { TemplatesController } from './templates.controller';
import { BoswellTemplatesRepo } from './templates.repo';
import { TemplatesService } from './templates.service';

@Module({
  imports: [PageModule, TransclusionModule],
  controllers: [TemplatesController],
  providers: [BoswellTemplatesRepo, TemplatesService],
  exports: [TemplatesService],
})
export class BoswellTemplatesModule {}
