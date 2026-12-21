'use client';

import { ReactNode } from 'react';

export interface Column<T> {
  key: string;
  header: string;
  cell?: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
}

export function DataTable<T>({
  columns,
  data,
  keyField = 'id' as string,
  emptyState,
  className = '',
  onRowClick,
}: {
  columns: Column<T>[];
  data: T[];
  keyField?: string;
  emptyState?: ReactNode;
  className?: string;
  onRowClick?: (row: T) => void;
}) {
  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div className={`overflow-x-auto rounded-xl border border-border bg-card ${className}`}>
      <table className="min-w-full divide-y divide-border text-sm">
        <thead className="bg-muted/70">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground ${col.headerClassName || ''}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.map((row, idx) => (
            <tr
              key={String((row as Record<string, unknown>)[keyField] ?? idx)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-muted/40' : 'hover:bg-muted/30'}`}
            >
              {columns.map((col) => (
                <td key={col.key} className={`px-4 py-3 text-foreground ${col.className || ''}`}>
                  {col.cell ? col.cell(row) : String((row as Record<string, unknown>)[col.key] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data.length === 0 && !emptyState && (
        <div className="px-4 py-8 text-center text-sm text-muted-foreground">No data available.</div>
      )}
    </div>
  );
}
