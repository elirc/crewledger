import { Module } from '@nestjs/common';
import { ApprovalPoliciesController } from './approval-policies.controller';
import { ApprovalPoliciesService } from './approval-policies.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { AssigneeFinder } from './assignee-finder';

@Module({
  controllers: [ApprovalsController, ApprovalPoliciesController],
  providers: [ApprovalsService, ApprovalPoliciesService, AssigneeFinder],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
