// BoswellOS layout (AGPL-3.0).
import { Module } from '@nestjs/common';
import { LayoutController } from './layout.controller';
import { LayoutRepo } from './layout.repo';
import { LayoutService } from './layout.service';

@Module({
  controllers: [LayoutController],
  providers: [LayoutRepo, LayoutService],
})
export class BoswellLayoutModule {}
