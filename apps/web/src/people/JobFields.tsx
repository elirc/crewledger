import type { Job, JobChange } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { departmentsQuery, indented, outline } from '../org/departments';
import { positionsQuery } from '../org/positions';
import { Field, SelectField, textOf } from '../shared/form';
import { hoursToType, parseHours } from '../shared/hours';
import { ErrorMessage, Loading } from '../shared/ui';
import { employmentTypeLabels } from './labels';

/**
 * A whole job, starting from the one someone has. The names of the fields are the ones of the
 * API, with a prefix when the job is a part of something larger.
 */
export function JobFields({ job, prefix = '' }: { job?: Job; prefix?: string }) {
  const departments = useQuery(departmentsQuery);
  const positions = useQuery(positionsQuery);
  // A select only looks at its default value once, so its options have to be there by then.
  if (departments.isPending || positions.isPending) {
    return <Loading label="Loading departments and positions" />;
  }
  const failed = [departments, positions].find((query) => !query.data);
  if (failed) return <ErrorMessage error={failed.error} retry={() => void failed.refetch()} />;

  // The ones an HR partner looks after. For a company admin that is all of them.
  const mine = outline(departments.data!.items).filter(({ department }) => department.canUpdate);
  // Someone keeps what they have, also when it has been archived.
  const hasOther = (known: { id: string }[], id?: string) =>
    id !== undefined && !known.some((one) => one.id === id);
  return (
    <>
      <SelectField
        label="Department"
        name={`${prefix}departmentId`}
        defaultValue={job?.department.id ?? ''}
      >
        {!job && <option value="">Choose a department</option>}
        {hasOther(
          mine.map(({ department }) => department),
          job?.department.id,
        ) && <option value={job!.department.id}>{job!.department.name}</option>}
        {mine.map(({ department, depth }) => (
          <option key={department.id} value={department.id}>
            {indented(department.name, depth)}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Position"
        name={`${prefix}positionId`}
        defaultValue={job?.position.id ?? ''}
      >
        {!job && <option value="">Choose a position</option>}
        {hasOther(positions.data!.items, job?.position.id) && (
          <option value={job!.position.id}>{job!.position.title}</option>
        )}
        {positions.data!.items.map((position) => (
          <option key={position.id} value={position.id}>
            {position.title}
          </option>
        ))}
      </SelectField>
      <div className="field-row">
        <SelectField
          label="Contract"
          name={`${prefix}employmentType`}
          defaultValue={job?.employmentType ?? 'full_time'}
        >
          {Object.entries(employmentTypeLabels).map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </SelectField>
        <Field
          label="Hours a week"
          name={`${prefix}weeklyMinutes`}
          inputMode="decimal"
          autoComplete="off"
          defaultValue={hoursToType(job?.weeklyMinutes ?? 40 * 60)}
        />
      </div>
    </>
  );
}

export const jobFrom = (form: FormData, prefix = '') => ({
  departmentId: textOf(form, `${prefix}departmentId`),
  positionId: textOf(form, `${prefix}positionId`),
  employmentType: textOf(form, `${prefix}employmentType`) as JobChange['employmentType'],
  // Zero hours are refused, with words for someone who typed something else than a number.
  weeklyMinutes: parseHours(textOf(form, `${prefix}weeklyMinutes`)) ?? 0,
});
