import type { ReactNode } from 'react';
import { useField } from './form';

interface Option {
  value: string;
  label: string;
  hint?: string;
  /** How far to indent it, for options that are inside another one. */
  depth?: number;
}

/** Several of a few. The form sends `name` once for every option that is ticked. */
export function CheckboxGroup({
  legend,
  name,
  hint,
  options,
  defaultValue,
  onChange,
}: {
  legend: string;
  name: string;
  hint?: ReactNode;
  options: Option[];
  defaultValue: string[];
  onChange?: (value: string, checked: boolean) => void;
}) {
  const field = useField({ name, hint });
  const { 'aria-invalid': invalid, 'aria-describedby': described } = field.control;
  return (
    <fieldset className="checkboxes" aria-describedby={described}>
      <legend>{legend}</legend>
      {field.hint}
      {options.map((option) => (
        <label key={option.value} style={{ marginInlineStart: `${(option.depth ?? 0) * 1.5}rem` }}>
          <input
            type="checkbox"
            name={name}
            value={option.value}
            defaultChecked={defaultValue.includes(option.value)}
            aria-invalid={invalid}
            onChange={(event) => onChange?.(option.value, event.target.checked)}
          />
          <span>
            {option.label}
            {option.hint && <span className="field__hint">{option.hint}</span>}
          </span>
        </label>
      ))}
      {field.error}
    </fieldset>
  );
}
