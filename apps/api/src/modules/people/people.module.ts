import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { OrgModule } from '../org';
import { CompensationService } from './compensation.service';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';
import { PeopleController } from './people.controller';
import { PeopleService } from './people.service';

@Module({
  imports: [AuditModule, CompaniesModule, OrgModule],
  controllers: [HistoryController, PeopleController],
  providers: [CompensationService, HistoryService, PeopleService],
  exports: [CompensationService, PeopleService],
})
export class PeopleModule {}
