'use client';

import type { ButtonHTMLAttributes, ElementType } from 'react';

export function Button({
  className = '',
  variant = 'solid',
  size = 'md',
  asChild = false,
  disabled = false,
  as: AsProp,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'solid' | 'outline' | 'ghost' | 'danger' | 'secondary';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  asChild?: boolean;
  as?: ElementType;
}) {
  const Comp = asChild ? (AsProp as ElementType ?? 'button') : 'button';

  const base =
    'inline-flex items-center justify-center rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50';

  const variants: Record<string, string> = {
    solid: 'bg-primary text-primary-foreground shadow-sm hover:brightness-95 focus-visible:ring-primary/40',
    secondary: 'bg-muted text-foreground hover:bg-muted/80 focus-visible:ring-primary/40',
    outline: 'border border-border bg-card text-foreground hover:bg-muted focus-visible:ring-primary/40',
    ghost: 'bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-primary/40',
    danger: 'bg-danger text-white hover:bg-danger/90 focus-visible:ring-danger/40',
  };

  const sizes: Record<string, string> = {
    sm: 'h-8 px-3 text-xs gap-1.5',
    md: 'h-10 px-4 gap-2',
    lg: 'h-11 px-6 gap-2.5',
    icon: 'h-9 w-9',
  };

  return (
    <Comp
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </Comp>
  );
}
