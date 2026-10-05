import { Module } from '@nestjs/common';
import { OrgModule } from '../org';
import { PeopleController } from './people.controller';
import { PeopleService } from './people.service';

@Module({
  imports: [OrgModule],
  controllers: [PeopleController],
  providers: [PeopleService],
  exports: [PeopleService],
})
export class PeopleModule {}
