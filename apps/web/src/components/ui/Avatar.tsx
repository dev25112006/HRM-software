'use client';
import type { HTMLAttributes } from 'react';
import { PrivateImage } from '@/components/PrivateImage';
import { resolveAvatarUrl } from '@/lib/http';

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  name?: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  userId?: string;
}

const sizes: Record<string, string> = {
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-11 w-11 text-base',
  xl: 'h-14 w-14 text-lg',
};

function initials(name?: string) {
  if (!name) return '?';
  return name
    .split(' ')
    .map((p) => p.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function Avatar({ name, src, userId, size = 'md', className = '', ...props }: AvatarProps) {
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden rounded-full bg-primary/10 font-semibold text-primary ${sizes[size]} ${className}`}
      {...props}
    >
      {src ? <PrivateImage src={resolveAvatarUrl(src, userId) ?? src} alt={name || 'Avatar'} className="h-full w-full object-cover" /> : (
        initials(name)
      )}
    </span>
  );
}
