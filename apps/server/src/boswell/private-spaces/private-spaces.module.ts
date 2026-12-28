// BoswellOS private spaces (AGPL-3.0).
import { Module } from '@nestjs/common';
import { SpaceModule } from '../../core/space/space.module';
import { PrivateSpacesController } from './private-spaces.controller';
import { PrivateSpacesService } from './private-spaces.service';

@Module({
  imports: [SpaceModule],
  controllers: [PrivateSpacesController],
  providers: [PrivateSpacesService],
})
export class BoswellPrivateSpacesModule {}
