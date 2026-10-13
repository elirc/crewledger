import { decideApprovalSchema, saveApprovalPolicySchema } from '.';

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
