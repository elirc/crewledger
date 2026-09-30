import { Injectable } from '@nestjs/common';
import type { OrgChartEntry } from '@crewledger/contracts';
import type { Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { employedOn, inForceOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';

@Injectable()
export class OrgChartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** The people who report to a manager today, or the top of the company without one. */
  async level(actor: UserActor, managerId?: string): Promise<OrgChartEntry[]> {
    this.access.assertCompany(actor, 'org.read');
    if (managerId) await this.access.assert(actor, 'org.read', managerId);

    const people = await this.prisma.client.employee.findMany({
      where: managerId ? this.reportsOf(actor, managerId) : this.withoutManager(actor),
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      select: { id: true, firstName: true, lastName: true },
    });

    const entries: OrgChartEntry[] = [];
    for (const person of people) {
      const job = await this.prisma.client.jobAssignment.findFirst({
        where: { companyId: actor.companyId, employeeId: person.id, ...inForceOn(actor.today) },
        select: { position: { select: { title: true } }, department: { select: { name: true } } },
      });
      const directReports = await this.prisma.client.employee.count({
        where: this.reportsOf(actor, person.id),
      });
      entries.push({
        id: person.id,
        name: `${person.firstName} ${person.lastName}`,
        positionTitle: job?.position.title ?? null,
        departmentName: job?.department.name ?? null,
        directReports,
      });
    }
    return entries;
  }

  private reportsOf({ companyId, today }: UserActor, managerId: string): Prisma.EmployeeWhereInput {
    return {
      companyId,
      ...employedOn(today),
      managers: { some: { managerId, ...inForceOn(today) } },
    };
  }

  /**
   * Someone whose manager has left belongs at the top until they get a new one. Otherwise
   * they, and everyone below them, would be nowhere in the chart.
   */
  private withoutManager({ companyId, today }: UserActor): Prisma.EmployeeWhereInput {
    return {
      companyId,
      ...employedOn(today),
      managers: { none: { ...inForceOn(today), manager: employedOn(today) } },
    };
  }
}
