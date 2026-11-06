import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { IdentityModule } from '../identity';
import { OrgModule } from '../org';
import { BankAccountsController } from './bank-accounts.controller';
import { BankAccountsService } from './bank-accounts.service';
import { CompensationService } from './compensation.service';
import { EmploymentController } from './employment.controller';
import { EmploymentService } from './employment.service';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';
import { PeopleController } from './people.controller';
import { PeopleService } from './people.service';

@Module({
  imports: [AuditModule, CompaniesModule, IdentityModule, OrgModule],
  controllers: [BankAccountsController, EmploymentController, HistoryController, PeopleController],
  providers: [
    BankAccountsService,
    CompensationService,
    EmploymentService,
    HistoryService,
    PeopleService,
  ],
  exports: [CompensationService, PeopleService],
})
export class PeopleModule {}
