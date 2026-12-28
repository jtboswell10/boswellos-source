import { Module } from '@nestjs/common';
import { CommentService } from './comment.service';
import { CommentController } from './comment.controller';
import { CollaborationModule } from '../../collaboration/collaboration.module';
import { BoswellGuestsModule } from '../../boswell/guests/guests.module';

@Module({
  imports: [CollaborationModule, BoswellGuestsModule],
  controllers: [CommentController],
  providers: [CommentService],
  exports: [CommentService],
})
export class CommentModule {}
