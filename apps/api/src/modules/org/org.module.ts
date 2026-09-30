import { Module } from '@nestjs/common';
import { OrgChartService } from './org-chart.service';
import { OrgController } from './org.controller';
import { OrgService } from './org.service';

@Module({
  controllers: [OrgController],
  providers: [OrgService, OrgChartService],
  exports: [OrgService],
})
export class OrgModule {}
