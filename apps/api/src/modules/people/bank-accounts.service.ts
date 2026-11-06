import { Injectable } from '@nestjs/common';
import type { BankAccountDetails, UpdateBankAccount } from '@crewledger/contracts';
import type { BankAccount, Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AuditService } from '../audit';
import { lockEmployment, type Whose } from './dated-change';
import { lastFour } from './masking';

/** Where people's pay goes. */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
  ) {}

  async read(actor: UserActor, employeeId: string): Promise<BankAccountDetails> {
    await this.access.assert(actor, 'bank_account.read', employeeId);
    const { companyId } = actor;
    const row = await inUse(this.prisma.client, { companyId, employeeId });
    if (!row) return { account: null };
    // Whoever gets into someone's session must not be able to copy the number.
    const seesAll = this.access.coversCompany(actor, 'bank_account.read');
    return {
      account: { holder: row.holder, number: seesAll ? row.number : lastFour(row.number) },
    };
  }

  /**
   * Replaces the account from now on. The old row stays, so that we can tell which account a
   * payment went to. Changing this is the easiest way to steal a salary, so everyone who has to
   * notice gets to know that it happened, and never the number.
   */
  async update(
    actor: UserActor,
    employeeId: string,
    account: UpdateBankAccount,
  ): Promise<BankAccountDetails> {
    await this.access.assert(actor, 'bank_account.update', employeeId);
    const { companyId, userId: changedBy } = actor;
    const whose = { companyId, employeeId };
    await this.prisma.transaction(async (tx) => {
      await lockEmployment(tx, whose);
      const before = await inUse(tx, whose);
      const fields = (['holder', 'number'] as const).filter(
        (field) => account[field] !== before?.[field],
      );
      if (fields.length === 0) return;

      const { holder, number } = account;
      const at = this.clock.now();
      await tx.bankAccount.updateMany({
        where: { ...whose, supersededAt: null },
        data: { supersededAt: at },
      });
      await tx.bankAccount.create({
        data: { ...whose, holder, number, recordedAt: at, recordedBy: changedBy },
      });
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'bank_account.changed', target, { fields });
      await this.outbox.publish(tx, companyId, 'bank_account.changed', { employeeId, changedBy });
    });
    return this.read(actor, employeeId);
  }
}

const inUse = (db: Db, whose: Whose): Promise<BankAccount | null> =>
  db.bankAccount.findFirst({ where: { ...whose, supersededAt: null } });
