import type { ContactDetails, EmployeePrivate, EmployeeProfile } from '@crewledger/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { Field, Form, textOf } from '../shared/form';
import { Button } from '../shared/ui';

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

  const submit = (values: FormData) => {
    // Only what was changed here, so that we do not undo a change someone else just made.
    const changes: ContactDetails = {};
    for (const field of contactFields) {
      const value = textOf(values, field).trim() || null;
      if (value !== opened[field]) changes[field] = value;
    }
    if (Object.keys(changes).length === 0) onDone();
    else save.mutate(changes);
  };
  const input = (name: (typeof contactFields)[number]) => ({
    name,
    defaultValue: opened[name] ?? '',
    // These may be someone else's details, so the browser must not fill in the reader's own.
    autoComplete: 'off',
  });

  return (
    <Form error={save.error} onSubmit={submit}>
      <Field label="Phone" type="tel" {...input('phone')} />
      <Field label="Personal email" type="email" {...input('personalEmail')} />
      <Field label="Address" maxLength={300} {...input('address')} />
      <div className="form-actions">
        <Button type="submit" busy={save.isPending}>
          Save
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
