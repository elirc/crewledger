import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { DocumentStorage, LocalDocumentStorage } from './document-storage';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [AuditModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, { provide: DocumentStorage, useClass: LocalDocumentStorage }],
})
export class LifecycleModule {}
