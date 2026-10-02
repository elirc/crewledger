import { Injectable } from '@nestjs/common';
import type { Me } from '@crewledger/contracts';
import { Prisma, type Db } from '@crewledger/db';
import { PERMISSIONS, scopesFor } from '@crewledger/permissions';
import type { SystemActor, UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { AppError } from '../../platform/problem';
import { PrismaService } from '../../platform/prisma.service';
import { SessionsService } from './sessions.service';

export interface NewAccount {
  employeeId: string;
  email: string;
  displayName: string;
}

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly sessions: SessionsService,
  ) {}

  async me(actor: UserActor | SystemActor): Promise<Me> {
    const { company, ...user } = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        company: { select: { id: true, name: true, currency: true, timeZone: true } },
      },
    });
    const permissions: Me['permissions'] = {};
    for (const name of PERMISSIONS) {
      const scopes = scopesFor(actor.roles, name);
      if (scopes.size > 0) permissions[name] = [...scopes];
    }
    return {
      user,
      company,
      employeeId: (actor.type === 'user' && actor.employeeId) || null,
      roles: actor.roles,
      today: actor.type === 'user' ? actor.today : null,
      permissions,
    };
  }

  /**
   * Gives an employee an account, without a password and without assigned roles. Returns
   * the user's ID.
   *
   * Let `account_exists` end your transaction. PostgreSQL refuses every further statement
   * in it, so catching the error and carrying on does not work.
   *
   * A closed account still counts, both for the employee record and for the address, which
   * is unique across companies. So this refuses someone who comes back. Opening the old
   * account here would silently bring back its password and its roles, and rehiring needs
   * its own method that removes both.
   */
  async createAccount(tx: Db, companyId: string, account: NewAccount): Promise<string> {
    const { employeeId, email, displayName } = account;
    try {
      const { id } = await tx.user.create({
        data: { companyId, employeeId, email, displayName },
        select: { id: true },
      });
      return id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppError.conflict(
          'account_exists',
          'This employee or this email address already has an account',
        );
      }
      throw error;
    }
  }

  /**
   * Closes an employee's account and ends its sessions. Does nothing when there is no
   * account or it is closed already, so it is safe to repeat.
   */
  async disableAccount(tx: Db, companyId: string, employeeId: string): Promise<void> {
    const user = await tx.user.findFirst({
      where: { companyId, employeeId, disabledAt: null },
      select: { id: true },
    });
    if (!user) return;
    await tx.user.update({ where: { id: user.id }, data: { disabledAt: this.clock.now() } });
    await this.sessions.revokeAll(tx, user.id);
  }
}
