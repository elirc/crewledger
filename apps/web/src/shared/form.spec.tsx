import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from './api';
import { Field, Form, SelectField, textOf } from './form';

const refused = (fields: Record<string, string>) =>
  new ApiError(422, 'validation_failed', 'Some fields need attention', fields);

function Example({ error, onSubmit }: { error?: unknown; onSubmit?: (v: FormData) => void }) {
  return (
    <Form error={error} onSubmit={onSubmit ?? (() => {})}>
      <Field label="Name" name="name" hint="As people know it" defaultValue="North Pier" />
      <Field label="Email" name="admin.email" />
      <SelectField label="Zone" name="zone" defaultValue="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </SelectField>
      <button>Save</button>
    </Form>
  );
}

describe('a form', () => {
  it('hands over what is in its fields', async () => {
    let values = new FormData();
    render(<Example onSubmit={(sent) => (values = sent)} />);
    await userEvent.type(screen.getByLabelText('Email'), 'ada@pier.example{Enter}');
    expect(textOf(values, 'name')).toBe('North Pier');
    expect(textOf(values, 'admin.email')).toBe('ada@pier.example');
    expect(textOf(values, 'zone')).toBe('b');
    expect(textOf(values, 'unknown')).toBe('');
  });

  it('puts each message at its field and goes to the first one', () => {
    const { rerender } = render(<Example />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const error = refused({ zone: 'Choose a zone', 'admin.email': 'Enter an email address' });
    rerender(<Example error={error} />);
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAccessibleDescription('Enter an email address');
    expect(email).toBeInvalid();
    expect(email).toHaveFocus();
    expect(screen.getByLabelText('Zone')).toHaveAccessibleDescription('Choose a zone');
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('As people know it');
    expect(screen.getByLabelText('Name')).toBeValid();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Some fields need attention$/);
  });

  it('shows at the top what belongs to no field', () => {
    render(<Example error={refused({ currency: 'Choose another currency' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Choose another currency');
  });
});
