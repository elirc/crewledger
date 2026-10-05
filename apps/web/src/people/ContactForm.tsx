import type { ContactDetails, EmployeePrivate, EmployeeProfile } from '@crewledger/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../shared/api';
import { Field } from '../shared/form';
import { Button, ErrorMessage } from '../shared/ui';

const contactFields = ['phone', 'personalEmail', 'address'] as const;

export function ContactForm({
  person,
  details,
  onDone,
}: {
  person: EmployeeProfile;
  details: EmployeePrivate;
  onDone: () => void;
}) {
  // The profile may load again while the form is open, so keep what it was opened with.
  const [opened] = useState(details);
  const [form, setForm] = useState({
    phone: opened.phone ?? '',
    personalEmail: opened.personalEmail ?? '',
    address: opened.address ?? '',
  });
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body: ContactDetails) =>
      api<EmployeeProfile>(
        person.isSelf ? '/api/app/me/contact' : `/api/app/employees/${person.id}`,
        { method: 'PATCH', body },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['employees', person.id], updated);
      onDone();
    },
  });

  const submit = () => {
    // Only what was changed here, so that we do not undo a change someone else just made.
    const changes: ContactDetails = {};
    for (const field of contactFields) {
      const value = form[field].trim() || null;
      if (value !== opened[field]) changes[field] = value;
    }
    if (Object.keys(changes).length === 0) onDone();
    else save.mutate(changes);
  };
  const errors = save.error instanceof ApiError ? save.error.fields : {};
  const input = (field: (typeof contactFields)[number]) => ({
    value: form[field],
    error: errors[field],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [field]: event.target.value }),
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {save.isError && <ErrorMessage error={save.error} />}
      <Field label="Phone" type="tel" autoComplete="off" {...input('phone')} />
      <Field label="Personal email" type="email" autoComplete="off" {...input('personalEmail')} />
      <Field label="Address" autoComplete="off" maxLength={300} {...input('address')} />
      <div className="form-actions">
        <Button type="submit" busy={save.isPending}>
          Save
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
