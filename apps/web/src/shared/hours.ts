/** Time as the API sends it, in whole minutes, for people: `37 h 30 min`. */
export function formatHours(minutes: number): string {
  const all = Math.abs(minutes);
  const [hours, rest] = [Math.floor(all / 60), all % 60];
  const parts = [(hours > 0 || rest === 0) && `${hours} h`, rest > 0 && `${rest} min`];
  return `${minutes < 0 ? '-' : ''}${parts.filter(Boolean).join(' ')}`;
}

/** The same as a number of hours, for a field in which someone changes it. */
export const hoursToType = (minutes: number): string =>
  String(Math.round((minutes * 100) / 60) / 100);

/**
 * The minutes in what someone typed: `7.5`, `7,5` or `7:30`. Null when it is none of them. Two
 * decimals are less than a minute apart, so what `hoursToType` wrote is read as the same time.
 */
export function parseHours(text: string): number | null {
  const [, clockHours, clockMinutes] = /^(\d{1,3}):([0-5]\d)$/.exec(text.trim()) ?? [];
  if (clockHours !== undefined) return Number(clockHours) * 60 + Number(clockMinutes);
  const [, hours, hundredths = ''] = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text.trim()) ?? [];
  if (hours === undefined) return null;
  return Number(hours) * 60 + Math.round((Number(hundredths.padEnd(2, '0')) * 60) / 100);
}
