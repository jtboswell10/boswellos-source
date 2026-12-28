import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { PublicSpaceModule } from '../public-space/public-space.module';
import { ShareModule } from '../share/share.module';
import { BoswellSearchService } from '../../boswell/search/boswell-search.service';

@Module({
  imports: [PublicSpaceModule, ShareModule],
  controllers: [SearchController],
  providers: [SearchService, BoswellSearchService],
  exports: [SearchService, BoswellSearchService],
})
export class SearchModule {}
