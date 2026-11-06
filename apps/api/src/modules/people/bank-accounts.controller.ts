import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
  idSchema,
  updateBankAccountSchema,
  type BankAccountDetails,
  type UpdateBankAccount,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { BankAccountsService } from './bank-accounts.service';

@Controller('api/app/employees/:id/bank-account')
@Allow('user')
export class BankAccountsController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  read(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<BankAccountDetails> {
    return this.accounts.read(actor, id);
  }

  @Put()
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(updateBankAccountSchema)) body: UpdateBankAccount,
  ): Promise<BankAccountDetails> {
    return this.accounts.update(actor, id, body);
  }
}
