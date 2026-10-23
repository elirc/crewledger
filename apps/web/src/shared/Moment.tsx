import { formatMoment } from './dates';
import { useMe } from './me';

/** When something happened, for everyone in a company by the same clock. */
export function Moment({ at }: { at: string }) {
  const { company } = useMe();
  return <time dateTime={at}>{formatMoment(at, company?.timeZone ?? 'UTC')}</time>;
}
