import { Injectable } from '@nestjs/common';
import type {
  CreateCompany,
  Page,
  PlatformCompany,
  PlatformCompanyQuery,
} from '@crewledger/contracts';
import { Prisma, type CompanyStatus, type Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { SystemActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from './companies.service';

/**
 * What a system administrator can do to a company from outside it. This is the only class
 * here that touches tables of Identity and Employee records, see docs/domain-map.md.
 */
@Injectable()
export class PlatformCompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
  ) {}

  /** Sorted by name. The cursor is the ID of the last company on the previous page. */
  async list(
    actor: SystemActor,
    { cursor, limit }: PlatformCompanyQuery,
  ): Promise<Page<PlatformCompany>> {
    this.access.assertPlatform(actor, 'company.read');
    const after = cursor
      ? Prisma.sql`WHERE (c.name, c.id) > (SELECT name, id FROM companies WHERE id = ${cursor}::uuid)`
      : Prisma.empty;
    const rows = await this.summaries(
      this.prisma.client,
      Prisma.sql`${after} ORDER BY c.name, c.id LIMIT ${limit + 1}`,
    );
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }

  async create(actor: SystemActor, input: CreateCompany): Promise<PlatformCompany> {
    this.access.assertPlatform(actor, 'company.create');
    const { admin, ...company } = input;
    await this.companies.assertTimeZone(company.timeZone);

    return this.prisma.transaction(async (tx) => {
      // Skipping duplicates leaves the decision to the unique index. Looking first would let
      // two requests at the same moment both pass, and one of them would end in a 500.
      const [created] = await tx.company.createManyAndReturn({
        data: [company],
        skipDuplicates: true,
      });
      if (!created) {
        throw taken('slug_taken', 'slug', 'Another company already uses this short name');
      }
      const companyId = created.id;
      await tx.companySettings.create({ data: { companyId } });

      const [user] = await tx.user.createManyAndReturn({
        data: [{ companyId, email: admin.email, displayName: admin.displayName }],
        skipDuplicates: true,
      });
      if (!user) {
        throw taken('email_taken', 'admin.email', 'This email address already has an account');
      }
      await tx.userRole.create({ data: { userId: user.id, role: 'company_admin' } });
      const details = { firstAdminId: user.id };
      await this.audit.record(tx, actor, 'company.created', subject(companyId), details);
      await this.outbox.publish(tx, companyId, 'company.created', { companyId });
      return this.summary(tx, companyId);
    });
  }

  /** Doing it twice changes nothing the second time. */
  async setStatus(
    actor: SystemActor,
    companyId: string,
    status: CompanyStatus,
  ): Promise<PlatformCompany> {
    this.access.assertPlatform(actor, 'company.update');
    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.company.updateMany({
        where: { id: companyId, status: { not: status } },
        data: { status },
      });
      if (count === 1) {
        // Also on the way back. Someone who was signing in while the company was suspended may
        // have left a session behind, and it must not come to life now.
        await tx.session.updateMany({
          where: { revokedAt: null, user: { companyId } },
          data: { revokedAt: this.clock.now() },
        });
        const action = status === 'suspended' ? 'company.suspended' : 'company.reactivated';
        await this.audit.record(tx, actor, action, subject(companyId));
      }
      return this.summary(tx, companyId);
    });
  }

  private async summary(db: Db, companyId: string): Promise<PlatformCompany> {
    const [row] = await this.summaries(db, Prisma.sql`WHERE c.id = ${companyId}::uuid`);
    if (!row) throw AppError.notFound('The company');
    return row;
  }

  /** Counts only. A name or an email address of an employee must never leave this query. */
  private async summaries(db: Db, rest: Prisma.Sql): Promise<PlatformCompany[]> {
    const rows = await db.$queryRaw<(Omit<PlatformCompany, 'createdAt'> & { createdAt: Date })[]>`
      SELECT c.id, c.slug, c.name, c.time_zone AS "timeZone", c.currency,
        c.status::text AS status, c.created_at AS "createdAt",
        (
          SELECT count(*)::int FROM employees e
          WHERE e.company_id = c.id AND e.start_date <= day.today
            AND (e.end_date IS NULL OR e.end_date > day.today)
        ) AS "employeeCount",
        (
          SELECT count(*)::int FROM users u
          WHERE u.company_id = c.id AND u.disabled_at IS NULL
        ) AS "userCount"
      FROM companies c
      CROSS JOIN LATERAL (
        SELECT (${this.clock.now()}::timestamptz AT TIME ZONE c.time_zone)::date AS today
      ) AS day
      ${rest}`;
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }
}

/** For the audit log. The company is what changed, and its admins may read about it. */
const subject = (companyId: string) => ({ type: 'company', id: companyId, companyId });

const taken = (code: string, path: string, message: string) =>
  AppError.conflict(code, message, [{ path, message }]);
