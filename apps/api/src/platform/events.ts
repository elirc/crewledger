import { applyDecorators, Injectable, SetMetadata } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { ApprovalSubjectType } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { Db } from '@crewledger/db';

/**
 * Every domain event and its payload. Payloads carry IDs, never copies of records, and
 * never an amount.
 * Only add optional fields: an old job may still be waiting when new code starts.
 */
export interface DomainEvents {
  'company.created': { companyId: string };
  /**
   * The days on which other public holidays count for the company. Null means from then on.
   * Whoever changes a shared calendar has to publish it for every company that uses it.
   */
  'holidays.changed': { from: Day; to: Day | null };
  'employee.hired': { employeeId: string };
  /** When the last day is recorded, which may be long before it or after it. */
  'employee.terminated': { employeeId: string };
  /** They stay after all. Take back whatever `employee.terminated` started. */
  'employee.termination_undone': { employeeId: string };
  /** The days that changed, which may be in the past. A null end means from then on. */
  'job.changed': { employeeId: string; effectiveFrom: Day; effectiveTo: Day | null };
  'compensation.changed': { employeeId: string; effectiveFrom: Day; effectiveTo: Day | null };
  /** Tell the person, because it may not have been them. `changedBy` is a user ID. */
  'bank_account.changed': { employeeId: string; changedBy: string };
  /** It is this person's turn to decide. Sent again when a step goes to someone else. */
  'approval.requested': {
    requestId: string;
    stepId: string;
    assigneeId: string;
    subjectType: ApprovalSubjectType;
    subjectId: string;
  };
  /**
   * Every module that asks for approvals gets these, so look at `subjectType` first. There is
   * none for a request that was cancelled.
   */
  'approval.completed': {
    requestId: string;
    subjectType: ApprovalSubjectType;
    subjectId: string;
    /** A user ID. */
    requestedBy: string;
    outcome: 'approved' | 'rejected';
  };
  /** The row is gone, and the file under this key can go too. The key says nothing about anyone. */
  'document.removed': { storageKey: string };
  'leave.approved': { requestId: string; employeeId: string; from: Day; to: Day };
  /** Only for leave that was approved before. A request that was still waiting says nothing. */
  'leave.cancelled': { requestId: string; employeeId: string; from: Day; to: Day };
  /** The hours on these days can be paid from now on. */
  'timesheet.approved': { timesheetId: string; employeeId: string; from: Day; to: Day };
  /**
   * The days on which someone may be in other benefit plans. It never says which ones, because
   * that can say something about their health. The employee is null when a plan ends on another
   * day, which concerns everybody who is in it.
   * When someone leaves, or stays after all, there is only `job.changed`, with the same days.
   */
  'enrolment.changed': { employeeId: string | null; effectiveFrom: Day; effectiveTo: Day | null };
  /** Also when an HR partner gets more departments, because that shows them more salaries. */
  'user.role_granted': {
    userId: string;
    role: 'hr_partner' | 'payroll_admin' | 'company_admin';
    grantedBy: string;
  };
}
export type EventType = keyof DomainEvents;

export interface DomainEvent<T extends EventType = EventType> {
  /** The same on every delivery, so consumers can recognise a repeat. */
  id: string;
  type: T;
  /** Null for events that concern the platform and not one company. */
  companyId: string | null;
  payload: DomainEvents[T];
}

@Injectable()
export class Outbox {
  /** Call inside the transaction that makes the change. The event exists only if it commits. */
  async publish<T extends EventType>(
    tx: Db,
    companyId: string | null,
    type: T,
    payload: DomainEvents[T],
  ): Promise<void> {
    await tx.outboxEvent.create({ data: { companyId, type, payload } });
  }
}

const CONSUMER = 'crewledger:consumer';
const HANDLES = 'crewledger:handles';
const SCHEDULED = 'crewledger:scheduled';

/** A class that reacts to events. Each consumer has its own queue, retries and backlog. */
export const EventConsumer = (queue: string) =>
  applyDecorators(Injectable(), SetMetadata(CONSUMER, queue));

/** Delivery is at least once, so the method must be safe to run twice for one event. */
export const OnEvent = (...types: EventType[]) => SetMetadata(HANDLES, types);

/**
 * Runs a method on the worker at an interval. A run that takes longer than the interval
 * overlaps with the next one, so the method must be safe to run twice at the same time.
 */
export const Scheduled = (name: string, everyMs: number) =>
  SetMetadata(SCHEDULED, { name, everyMs });

type Handler = (event: DomainEvent) => Promise<void>;

@Injectable()
export class EventRegistry {
  readonly consumers = new Map<string, Map<EventType, Handler>>();
  readonly scheduled = new Map<string, { everyMs: number; run: () => Promise<void> }>();
  private scanned = false;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
  ) {}

  scan(): this {
    if (this.scanned) return this;
    this.scanned = true;
    for (const { instance, metatype } of this.discovery.getProviders()) {
      if (!instance || typeof instance !== 'object' || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance);
      const queue = Reflect.getMetadata(CONSUMER, metatype) as string | undefined;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const method = prototype[name] as (...args: unknown[]) => Promise<void>;
        const types = Reflect.getMetadata(HANDLES, method) as EventType[] | undefined;
        const job = Reflect.getMetadata(SCHEDULED, method) as
          { name: string; everyMs: number } | undefined;
        if (types) {
          if (!queue) throw new Error(`${metatype.name}.${name} needs @EventConsumer on its class`);
          const handlers = this.consumers.get(queue) ?? new Map<EventType, Handler>();
          for (const type of types) {
            if (handlers.has(type)) throw new Error(`${queue} handles ${type} twice`);
            handlers.set(type, (event) => method.call(instance, event));
          }
          this.consumers.set(queue, handlers);
        }
        if (job) {
          if (this.scheduled.has(job.name)) throw new Error(`two jobs are named ${job.name}`);
          this.scheduled.set(job.name, { everyMs: job.everyMs, run: () => method.call(instance) });
        }
      }
    }
    return this;
  }
}
