import type {
  FormHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { ApiError } from './api';
import { ErrorMessage } from './ui';

const FieldErrors = createContext<Record<string, string>>({});

/**
 * A form that shows what the API refused. A field finds its own message through its `name`,
 * which is the path in the contract, such as `admin.email`. The first of them gets the focus.
 * Messages that no field is there for appear at the top, so none is lost.
 *
 * `onSubmit` gets the values as they are in the page, so fields can use `defaultValue`.
 */
export function Form({
  error,
  onSubmit,
  children,
  ...rest
}: Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> & {
  error?: unknown;
  onSubmit: (values: FormData) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [unplaced, setUnplaced] = useState<string[]>([]);
  const fields = error instanceof ApiError ? error.fields : noErrors;

  useEffect(() => {
    const names = new Set(Array.from(form.current!.elements, (el) => el.getAttribute('name')));
    setUnplaced(
      Object.entries(fields).flatMap(([name, message]) => (names.has(name) ? [] : [message])),
    );
    form.current!.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fields]);

  return (
    <form
      {...rest}
      ref={form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(new FormData(event.currentTarget));
      }}
    >
      {Boolean(error) && (
        <ErrorMessage error={error}>
          {unplaced.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </ErrorMessage>
      )}
      <FieldErrors value={fields}>{children}</FieldErrors>
    </form>
  );
}

const noErrors: Record<string, string> = {};

/**
 * What the page can tell is wrong by itself, in the shape of an answer from the API, so that it
 * shows up in the same place. The keys are the names of the fields.
 */
export const invalid = (fields: Record<string, string>) =>
  new ApiError(422, 'validation_failed', 'Some fields need attention', fields);

/** The text of one field of a form. */
export function textOf(values: FormData, name: string): string {
  const value = values.get(name);
  return typeof value === 'string' ? value : '';
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  /** Only when the field is not in a `Form`, or its name is not the one the API uses. */
  error?: string;
}

export function Field({
  label,
  hint,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  const field = useField({ name: input.name, hint, error });
  return (
    <div className="field">
      <label htmlFor={field.id}>{label}</label>
      {field.hint}
      <input {...input} {...field.control} />
      {field.error}
    </div>
  );
}

/**
 * A text or a day to search for, which is kept in the address. It is the same input all the
 * time, so whoever presses Enter in it stays in it.
 */
export function SearchField({
  value,
  type = 'search',
  ...rest
}: {
  label: string;
  name: string;
  value: string;
  type?: 'search' | 'date';
  error?: string;
}) {
  const [text, setText] = useState(value);
  const [applied, setApplied] = useState(value);
  // The address has changed, for example after going back.
  if (applied !== value) {
    setApplied(value);
    setText(value);
  }
  return (
    <Field
      {...rest}
      type={type}
      maxLength={100}
      value={text}
      onChange={(event) => setText(event.target.value)}
    />
  );
}

/** Pass the `<option>`s as children. */
export function SelectField({
  label,
  hint,
  error,
  ...select
}: SelectHTMLAttributes<HTMLSelectElement> & FieldProps) {
  const field = useField({ name: select.name, hint, error });
  return (
    <div className="field">
      <label htmlFor={field.id}>{label}</label>
      {field.hint}
      <select {...select} {...field.control} />
      {field.error}
    </div>
  );
}

/** For more than one line. */
export function TextAreaField({
  label,
  hint,
  error,
  ...area
}: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps) {
  const field = useField({ name: area.name, hint, error });
  return (
    <div className="field">
      <label htmlFor={field.id}>{label}</label>
      {field.hint}
      <textarea rows={3} {...area} {...field.control} />
      {field.error}
    </div>
  );
}

/** Something that is true or not. The form has `name` only when it is ticked. */
export function CheckboxField({
  label,
  hint,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  const field = useField({ name: input.name, hint, error });
  return (
    <div className="checkboxes">
      <label>
        <input {...input} {...field.control} type="checkbox" />
        <span>{label}</span>
      </label>
      {field.hint}
      {field.error}
    </div>
  );
}

/** Ties a hint and an error to the control they are about. */
export function useField({ name, hint, error }: Omit<FieldProps, 'label'> & { name?: string }) {
  const id = useId();
  const fromForm = useContext(FieldErrors);
  const message = error ?? (name === undefined ? undefined : fromForm[name]);
  const described = [hint && `${id}-hint`, message && `${id}-error`].filter(Boolean).join(' ');
  return {
    id,
    control: {
      id,
      'aria-invalid': message ? (true as const) : undefined,
      'aria-describedby': described || undefined,
    },
    hint: hint && (
      <p className="field__hint" id={`${id}-hint`}>
        {hint}
      </p>
    ),
    error: message && (
      <p className="field__error" id={`${id}-error`}>
        {message}
      </p>
    ),
  };
}
