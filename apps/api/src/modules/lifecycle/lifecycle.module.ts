import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { PeopleModule } from '../people';
import { ChecklistsConsumer } from './checklists.consumer';
import { ChecklistsController } from './checklists.controller';
import { ChecklistsService } from './checklists.service';
import { DocumentStorage, LocalDocumentStorage } from './document-storage';
import { DocumentsConsumer } from './documents.consumer';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [AuditModule, PeopleModule],
  controllers: [ChecklistsController, DocumentsController],
  providers: [
    ChecklistsConsumer,
    ChecklistsService,
    DocumentsConsumer,
    DocumentsService,
    { provide: DocumentStorage, useClass: LocalDocumentStorage },
  ],
})
export class LifecycleModule {}
