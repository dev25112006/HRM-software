import type { ReactNode } from 'react';

export function Card({
  title,
  children,
  footer,
  className = '',
  headerAction,
  id,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  headerAction?: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className={`rounded-2xl border border-border bg-card p-5 shadow-card transition-shadow hover:shadow-card-hover ${className}`}>
      {(title || headerAction) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold text-foreground">{title}</h2>}
          {headerAction}
        </div>
      )}
      <div>{children}</div>
      {footer && <div className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">{footer}</div>}
    </section>
  );
}
