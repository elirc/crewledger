import type { Key, ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';

export interface Column<Row> {
  header: string;
  render: (row: Row) => ReactNode;
  /** For numbers and amounts, so that their digits line up. */
  align?: 'end';
  /** For buttons. They say what they do, so a narrow screen leaves out the header. */
  isAction?: boolean;
}

/**
 * The first column names the row. On a narrow screen every row becomes a block with the name on
 * top, and the headers move next to the values. That takes `display: block`, which makes some
 * browsers forget that it is a table, so the roles are written out.
 */
export function DataTable<Row>({
  label,
  columns,
  rows,
  rowKey,
}: {
  label: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => Key;
}) {
  const className = (column: Column<Row>) => (column.align === 'end' ? 'align-end' : undefined);
  const [name, ...others] = columns;
  if (!name) return null;
  return (
    <table className="table" role="table" aria-label={label}>
      <thead role="rowgroup">
        <tr role="row">
          {columns.map((column) => (
            <th key={column.header} role="columnheader" scope="col" className={className(column)}>
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((row) => (
          <tr key={rowKey(row)} role="row">
            <th role="rowheader" scope="row" className={className(name)}>
              {name.render(row)}
            </th>
            {others.map((column) => (
              <td
                key={column.header}
                role="cell"
                className={className(column)}
                data-label={column.isAction ? undefined : column.header}
              >
                {column.render(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Moves through a list that the API sends in pages. The place is in the address as `cursor`,
 * next to the filters, so a page can be shared and reloaded. The API only knows the way
 * forward. One page back is what the Back button does.
 */
export function Pager({ label, nextCursor }: { label: string; nextCursor: string | null }) {
  const [params] = useSearchParams();
  const startingAt = (cursor: string | null) => {
    const search = new URLSearchParams(params);
    if (cursor) search.set('cursor', cursor);
    else search.delete('cursor');
    return { search: search.size > 0 ? `?${search}` : '' };
  };
  const isFirst = !params.get('cursor');
  if (isFirst && !nextCursor) return null;
  return (
    <nav className="pager" aria-label={label}>
      {!isFirst && (
        <Link className="button button--secondary" to={startingAt(null)}>
          First page
        </Link>
      )}
      {nextCursor && (
        <Link className="button button--secondary" to={startingAt(nextCursor)}>
          Next page
        </Link>
      )}
    </nav>
  );
}
