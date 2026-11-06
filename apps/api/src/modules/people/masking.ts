/** Enough to recognise a number by, and not enough to use it. */
export const lastFour = (value: string): string => value.slice(-4).padStart(value.length, '*');
