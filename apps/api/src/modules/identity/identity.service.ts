import { Injectable } from '@nestjs/common';
import type { Me } from '@crewledger/contracts';
import { PERMISSIONS, scopesFor } from '@crewledger/permissions';
import type { SystemActor, UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';

@Injectable()
export class IdentityService {
  constructor(private readonly prisma: PrismaService) {}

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
}
