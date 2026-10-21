import { createApprovalDelegationSchema, decideApprovalSchema, saveApprovalPolicySchema } from '.';

describe('deciding', () => {
  it('needs a reason for a rejection only', () => {
    expect(decideApprovalSchema.parse({ decision: 'approve' }).comment).toBe('');
    expect(
      decideApprovalSchema.safeParse({ decision: 'reject', comment: 'No budget' }).success,
    ).toBe(true);
    for (const comment of [undefined, '', '   ']) {
      const result = decideApprovalSchema.safeParse({ decision: 'reject', comment });
      expect(result.error?.issues[0]).toMatchObject({ path: ['comment'] });
    }
  });
});

describe('a policy', () => {
  const accepts = (steps: unknown[]) =>
    saveApprovalPolicySchema.safeParse({ active: true, steps }).success;
  const when = { fact: 'increase_bps', above: 1000 };

  it('has at least one step that always applies', () => {
    expect(accepts([])).toBe(false);
    expect(accepts([{ kind: 'company_admin', when }])).toBe(false);
    expect(accepts([{ kind: 'hr_partner' }, { kind: 'company_admin', when }])).toBe(true);
  });

  it('asks for each kind of approver once', () => {
    expect(accepts([{ kind: 'hr_partner' }, { kind: 'hr_partner', when }])).toBe(false);
  });

  it('knows its approvers and conditions by name', () => {
    expect(accepts([{ kind: 'the_boss' }])).toBe(false);
    expect(
      accepts([
        { kind: 'hr_partner' },
        { kind: 'company_admin', when: { ...when, fact: 'amount' } },
      ]),
    ).toBe(false);
    expect(
      accepts([{ kind: 'hr_partner' }, { kind: 'company_admin', when: { ...when, above: 0.5 } }]),
    ).toBe(false);
  });
});

describe('a delegation', () => {
  const employeeId = '0197a5b0-0000-7000-8000-000000000001';
  const accepts = (from: string, to: string) =>
    createApprovalDelegationSchema.safeParse({ employeeId, from, to }).success;

  it('lasts at least one day', () => {
    expect(accepts('2026-10-19', '2026-10-20')).toBe(true);
    expect(accepts('2026-10-19', '2026-10-19')).toBe(false);
    expect(accepts('2026-10-19', '2026-10-18')).toBe(false);
  });

  it('covers every kind of request unless it names one', () => {
    const range = { employeeId, from: '2026-10-19', to: '2026-10-20' };
    expect(createApprovalDelegationSchema.parse(range).subjectType).toBeNull();
  });
});
