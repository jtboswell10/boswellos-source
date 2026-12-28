// BoswellOS connectors (AGPL-3.0).
// Nest wrapper: gives the queue worker the shared indexer, wired to the app's
// database and storage.
import { Injectable, Logger } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { StorageService } from '../../integrations/storage/storage.service';
import { AttachmentTextIndexer, IndexOutcome } from './attachment-indexer';

@Injectable()
export class BoswellAttachmentIndexService {
  private readonly logger = new Logger('BoswellAttachmentIndex');
  private readonly indexer: AttachmentTextIndexer;

  constructor(
    @InjectKysely() db: KyselyDB,
    storage: StorageService,
  ) {
    this.indexer = new AttachmentTextIndexer(db as any, storage, {
      warn: (m) => this.logger.warn(m),
    });
  }

  indexAttachment(attachmentId: string): Promise<IndexOutcome> {
    return this.indexer.indexAttachment(attachmentId);
  }
}
