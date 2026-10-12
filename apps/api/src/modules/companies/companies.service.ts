import { Injectable } from '@nestjs/common';
import { timeZoneSchema, type CompanyDetails, type UpdateCompany } from '@crewledger/contracts';
import type { Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** For other modules, which have already decided that the caller may know. */
  async details(companyId: string, db: Db = this.prisma.client): Promise<CompanyDetails> {
    const row = await db.company.findUnique({
      where: { id: companyId },
      include: { settings: true },
    });
    if (!row) throw AppError.notFound('The company');
    // Written together with the company, so a missing row is a bug and not a default.
    if (!row.settings) throw new Error(`company ${companyId} has no settings`);
    const { id, slug, name, timeZone, currency } = row;
    return { id, slug, name, timeZone, currency, weekStartsOn: row.settings.weekStartsOn };
  }

  async read(actor: UserActor): Promise<CompanyDetails> {
    this.access.assertCompany(actor, 'company.read');
    return this.details(actor.companyId);
  }

  async update(actor: UserActor, change: UpdateCompany): Promise<CompanyDetails> {
    this.access.assertCompany(actor, 'company.update');
    if (change.timeZone !== undefined) await this.assertTimeZone(change.timeZone);

    const { companyId } = actor;
    return this.prisma.transaction(async (tx) => {
      // Two admins may save at once, and the audit log has to say what each of them replaced.
      await this.lock(tx, companyId);
      const before = await this.details(companyId, tx);
      const changes = differences(before, change);
      if (Object.keys(changes).length === 0) return before;

      const { weekStartsOn, ...company } = change;
      await tx.company.update({
        where: { id: companyId },
        data: { ...company, settings: { update: { weekStartsOn } } },
      });
      await tx.auditEntry.create({
        data: {
          companyId,
          actorId: actor.userId,
          actorType: actor.type,
          action: 'company.updated',
          targetType: 'company',
          targetId: companyId,
          details: { changes },
        },
      });
      return this.details(companyId, tx);
    });
  }

  /**
   * Makes changes to how one company is set up wait for each other. NO KEY, because every
   * insert into a tenant table takes a key share lock on this row and must not wait.
   */
  async lock(tx: Db, companyId: string): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM companies WHERE id = ${companyId}::uuid FOR NO KEY UPDATE`;
  }

  /** What `update` accepts, so that nobody can choose a time zone and then be refused. */
  async timeZones(actor: UserActor): Promise<string[]> {
    this.access.assertCompany(actor, 'company.update');
    const known = await this.prisma.client.$queryRaw<{ name: string }[]>`
      SELECT name FROM pg_timezone_names ORDER BY name COLLATE "C"`;
    return known.map(({ name }) => name).filter((name) => timeZoneSchema.safeParse(name).success);
  }

  /**
   * PostgreSQL works out the company's day on every request, from its own copy of the time
   * zone list. A name that only Node knows would lock the whole company out.
   */
  async assertTimeZone(timeZone: string): Promise<void> {
    const known = await this.prisma.client.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_timezone_names WHERE name = ${timeZone}`;
    if (known.length > 0) return;
    throw AppError.invalid('validation_failed', 'Some fields need attention', [
      { path: 'timeZone', message: 'Choose a time zone such as Europe/Oslo' },
    ]);
  }
}

function differences(before: CompanyDetails, change: UpdateCompany) {
  const keys = Object.keys(change) as (keyof UpdateCompany)[];
  return Object.fromEntries(
    keys
      .filter((key) => change[key] !== undefined && change[key] !== before[key])
      .map((key) => [key, { from: before[key], to: change[key] }]),
  );
}
