import type { Compensation, EmployeeProfile, Hire } from '@crewledger/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../shared/api';
import { CheckboxField, Field, Form, SelectField, textOf } from '../shared/form';
import { useMe } from '../shared/me';
import { parseMoney } from '../shared/money';
import { PersonField } from '../shared/PersonField';
import { Button, PageHeader } from '../shared/ui';
import { JobFields, jobFrom } from './JobFields';
import { describePay } from './labels';
import { useReloadPeople } from './queries';

/** The names of the fields are the paths in the contract, so that each finds its message. */
export function HirePage() {
  const { today, company } = useMe();
  const navigate = useNavigate();
  const reload = useReloadPeople();
  const [payType, setPayType] = useState<Compensation['payType']>('salaried');
  const [amount, setAmount] = useState('');
  const amountMinor = parseMoney(amount);
  const hire = useMutation({
    mutationFn: (body: Hire) =>
      api<EmployeeProfile>('/api/app/employees', { method: 'POST', body }),
    onSuccess: (person) => {
      void reload();
      return navigate(`/people/${person.id}`);
    },
  });

  return (
    <>
      <PageHeader title="Hire someone" />
      <Form error={hire.error} onSubmit={(form) => hire.mutate(hireFrom(form))}>
        <section className="section" aria-labelledby="person-heading">
          <h2 id="person-heading">Person</h2>
          <div className="field-row">
            <Field label="First name" name="firstName" autoComplete="off" maxLength={100} />
            <Field label="Last name" name="lastName" autoComplete="off" maxLength={100} />
          </div>
          <Field
            label="Work email"
            name="workEmail"
            type="email"
            autoComplete="off"
            hint="It has to be new. Nobody can have had it before, also not somebody who left."
          />
          <div className="field-row">
            <Field label="Date of birth, if known" name="birthDate" type="date" min="1900-01-01" />
            <Field
              label="National ID, if known"
              name="nationalId"
              autoComplete="off"
              placeholder="FAKE-ID-00000000"
            />
          </div>
        </section>
        <section className="section" aria-labelledby="job-heading">
          <h2 id="job-heading">Job</h2>
          <Field
            label="First day"
            name="startDate"
            type="date"
            min="1900-01-01"
            defaultValue={today ?? ''}
            hint="Until then, only HR, payroll and their manager can see them."
          />
          <JobFields prefix="job." />
          <PersonField legend="Manager" name="managerId" nobody="Reports to nobody" />
        </section>
        <section className="section" aria-labelledby="pay-heading">
          <h2 id="pay-heading">Pay</h2>
          <div className="field-row">
            <SelectField
              label="Paid by the"
              name="compensation.payType"
              value={payType}
              onChange={(event) => setPayType(event.target.value as Compensation['payType'])}
            >
              <option value="salaried">Year</option>
              <option value="hourly">Hour</option>
            </SelectField>
            <Field
              label={`Pay for ${payType === 'salaried' ? 'a year' : 'an hour'} in ${company?.currency}`}
              name="compensation.amountMinor"
              inputMode="decimal"
              autoComplete="off"
              placeholder={payType === 'salaried' ? '42000' : '19.50'}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </div>
          <CheckboxField label="Overtime is paid" name="compensation.overtimeEligible" />
          <p className="notice">
            Nobody approves the first pay, so look at it once more before you save it
            {company && amountMinor !== null && (
              <>
                {': '}
                <strong>
                  {describePay({ payType, rate: { amountMinor, currency: company.currency } })}
                </strong>
              </>
            )}
            .
          </p>
        </section>
        <section className="section" aria-labelledby="account-heading">
          <h2 id="account-heading">Account</h2>
          <CheckboxField
            label="Make an account with the work email address"
            name="createAccount"
            defaultChecked
            hint="It has no password yet, so they sign in with company SSO."
          />
        </section>
        <div className="form-actions">
          <Button type="submit" busy={hire.isPending}>
            Hire
          </Button>
        </div>
      </Form>
    </>
  );
}

function hireFrom(form: FormData): Hire {
  return {
    firstName: textOf(form, 'firstName'),
    lastName: textOf(form, 'lastName'),
    workEmail: textOf(form, 'workEmail'),
    birthDate: textOf(form, 'birthDate') || null,
    nationalId: textOf(form, 'nationalId').trim() || null,
    startDate: textOf(form, 'startDate'),
    job: jobFrom(form, 'job.'),
    // Not the same as having chosen nobody. The API asks for a choice.
    managerId: form.has('managerId') ? textOf(form, 'managerId') || null : '',
    compensation: {
      payType: textOf(form, 'compensation.payType') as Compensation['payType'],
      // Zero is refused, with words for someone who typed something else than an amount.
      amountMinor: parseMoney(textOf(form, 'compensation.amountMinor')) ?? 0,
      overtimeEligible: form.has('compensation.overtimeEligible'),
    },
    createAccount: form.has('createAccount'),
  };
}
