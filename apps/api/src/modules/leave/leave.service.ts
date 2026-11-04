import { Injectable } from '@nestjs/common';
import { intersect, toDay, type Day } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { PrismaService } from '../../platform/prisma.service';
import type { Period } from './entitlement';
import { touching } from './requests.service';
import { WorkdaysService } from './workdays.service';

/** One day that somebody is away with approval. */
export interface LeaveDay {
  employeeId: string;
  day: Day;
  /** What they would have worked. */
  minutes: number;
  paid: boolean;
}

/** For other modules. Nothing here checks who is asking. */
@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workdays: WorkdaysService,
  ) {}

  /**
   * The approved leave of people on the days in [from, to), by employee and day. Weekends and
   * public holidays are not leave, and neither is a day after someone's last one.
   */
  async approvedLeave(
    companyId: string,
    employeeIds: string[],
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<LeaveDay[]> {
    const asked: Period = { from, to };
    const requests = await db.leaveRequest.findMany({
      where: {
        AND: [{ companyId, employeeId: { in: employeeIds }, status: 'approved' }, touching(asked)],
      },
      orderBy: [{ employeeId: 'asc' }, { firstDay: 'asc' }],
      select: {
        employeeId: true,
        firstDay: true,
        endDay: true,
        type: { select: { paid: true } },
      },
    });
    const people = [...new Set(requests.map(({ employeeId }) => employeeId))];
    const workdays = await this.workdays.load(db, companyId, people, asked);
    return requests.flatMap(({ employeeId, firstDay, endDay, type: { paid } }) => {
      const days = intersect({ from: toDay(firstDay), to: toDay(endDay) }, asked);
      if (!days) return [];
      return workdays
        .of(employeeId, { from: days.from, to: days.to ?? to })
        .map(({ day, minutes }) => ({ employeeId, day, minutes, paid }));
    });
  }
}
