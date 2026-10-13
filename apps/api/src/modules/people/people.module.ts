import { Module } from '@nestjs/common';
import { CompaniesModule } from '../companies';
import { OrgModule } from '../org';
import { CompensationService } from './compensation.service';
import { PeopleController } from './people.controller';
import { PeopleService } from './people.service';

@Module({
  imports: [CompaniesModule, OrgModule],
  controllers: [PeopleController],
  providers: [CompensationService, PeopleService],
  exports: [CompensationService, PeopleService],
})
export class PeopleModule {}
