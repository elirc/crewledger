import type { EmployeePage, EmployeeSummary } from '@crewledger/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './api';
import { useField } from './form';

export interface Choice {
  /** Empty for the choice of nobody. */
  id: string;
  name: string;
}

/** As many as fit on a phone, so that nobody has to scroll past them to the button. */
const SHOWN = 6;

/**
 * One person out of a company that may have thousands. Someone types a part of a name, and
 * chooses from radio buttons, which every browser and screen reader already knows how to use.
 * The form gets the ID, or an empty text for nobody, or nothing as long as nothing is chosen.
 */
export function PersonField({
  legend,
  name,
  hint,
  nobody,
  defaultValue,
  without,
}: {
  legend: string;
  name: string;
  hint?: string;
  /** What it says when it can be nobody, such as "Reports to nobody". */
  nobody?: string;
  defaultValue?: Choice;
  /** The ID of someone who makes no sense here, such as the person it is about. */
  without?: string | null;
}) {
  const field = useField({ name, hint });
  const { id, ...described } = field.control;
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState(defaultValue);
  const search = useSettled(text.trim());
  const people = useQuery({
    queryKey: ['employees', 'matching', search],
    queryFn: ({ signal }) =>
      api<EmployeePage>('/api/app/employees', { query: { q: search, limit: 20 }, signal }),
    enabled: search !== '',
    placeholderData: keepPreviousData,
  });

  const found = search ? (people.data?.items ?? []).filter((one) => canBeChosen(one, without)) : [];
  const matches = found.slice(0, SHOWN).map(asChoice);
  const others: Choice[] = nobody === undefined ? [] : [{ id: '', name: nobody }];
  // Whoever is chosen stays in sight while someone looks for another person.
  if (chosen && ![...others, ...matches].some((choice) => choice.id === chosen.id)) {
    others.push(chosen);
  }

  // People who left are not in the matches, so there can be few of them here and more to come.
  const hasMore = found.length > SHOWN || Boolean(people.data?.nextCursor);
  let status = '';
  if (people.isError) status = 'The search did not work. Please try again.';
  else if (search && people.isPending) status = 'Searching…';
  else if (search && hasMore) status = 'More people match. Type more of the name.';
  else if (search && found.length === 0) status = 'Nobody matches.';

  return (
    // The name is here as well, so that a form knows there is a place for its message.
    <fieldset className="person-field" name={name}>
      <legend>{legend}</legend>
      {field.hint}
      <input
        {...described}
        id={id}
        type="search"
        aria-label={`Search for a person: ${legend}`}
        placeholder="Type a name"
        autoComplete="off"
        maxLength={100}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // It would send the form, before anyone has been chosen.
          if (event.key === 'Enter') event.preventDefault();
        }}
      />
      {[...others, ...matches].map((choice) => (
        <label key={choice.id}>
          <input
            type="radio"
            name={name}
            value={choice.id}
            checked={chosen?.id === choice.id}
            onChange={() => setChosen(choice)}
          />
          <span>{choice.name}</span>
        </label>
      ))}
      <p className="field__hint" role="status">
        {status}
      </p>
      {field.error}
    </fieldset>
  );
}

const canBeChosen = (person: EmployeeSummary, without?: string | null) =>
  person.status !== 'left' && person.id !== without;

/** With the position, because two people can have the same name. */
const asChoice = ({ id, firstName, lastName, positionTitle }: EmployeeSummary): Choice => ({
  id,
  name: [`${firstName} ${lastName}`, positionTitle].filter(Boolean).join(', '),
});

/** The value once someone has stopped typing for a moment. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
