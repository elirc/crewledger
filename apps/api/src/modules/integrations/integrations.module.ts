import { Module } from '@nestjs/common';
import { JournalExportService } from './journal-export.service';

@Module({ providers: [JournalExportService] })
export class IntegrationsModule {}
