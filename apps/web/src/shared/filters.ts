import { useSearchParams } from 'react-router';

/**
 * The filters of a list, kept in the address. So a list can be shared and reloaded, and Back
 * goes to the one before. A filter that has its default value is left out of the address.
 */
export function useFilters<T extends Record<string, string>>(defaults: T) {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [name, params.get(name) ?? value]),
  ) as T;

  const setFilters = (changed: Partial<T>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [name, value] of Object.entries(changed)) {
        if (value === defaults[name]) next.delete(name);
        else next.set(name, value as string);
      }
      // A place in the old list means nothing in the new one.
      next.delete('cursor');
      return next;
    });

  return { filters, setFilters, cursor: params.get('cursor') ?? undefined };
}
