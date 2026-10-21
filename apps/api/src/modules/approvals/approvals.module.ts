import { Module } from '@nestjs/common';
import { CompaniesModule } from '../companies';
import { ApprovalPoliciesController } from './approval-policies.controller';
import { ApprovalPoliciesService } from './approval-policies.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { AssigneeFinder } from './assignee-finder';
import { DelegationsController } from './delegations.controller';
import { DelegationsService } from './delegations.service';
import { StepsService } from './steps.service';

@Module({
  imports: [CompaniesModule],
  controllers: [ApprovalsController, ApprovalPoliciesController, DelegationsController],
  providers: [
    ApprovalsService,
    ApprovalPoliciesService,
    AssigneeFinder,
    DelegationsService,
    StepsService,
  ],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
