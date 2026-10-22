import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { PeopleModule } from '../people';
import { ChecklistsConsumer } from './checklists.consumer';
import { DocumentStorage, LocalDocumentStorage } from './document-storage';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [AuditModule, PeopleModule],
  controllers: [DocumentsController],
  providers: [
    ChecklistsConsumer,
    DocumentsService,
    { provide: DocumentStorage, useClass: LocalDocumentStorage },
  ],
})
export class LifecycleModule {}
