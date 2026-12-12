'use client';

import { useEffect, useId, useState } from 'react';

export interface SearchableOption {
  value: string;
  label: string;
}

interface SearchableCreatableSelectProps {
  label: string;
  value: string;
  options: SearchableOption[];
  onChange: (value: string) => void;
  onCreate?: (value: string) => Promise<SearchableOption>;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
}

export function SearchableCreatableSelect({
  label,
  value,
  options,
  onChange,
  onCreate,
  placeholder = 'Search or select',
  error,
  disabled,
}: SearchableCreatableSelectProps) {
  const generatedId = useId();
  const inputId = `${generatedId}-input`;
  const listId = `${generatedId}-options`;
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const selected = options.find((option) => option.value === value);
  const exactMatch = options.some((option) => option.label.toLocaleLowerCase() === query.trim().toLocaleLowerCase());

  useEffect(() => {
    setQuery(selected?.label ?? '');
  }, [selected?.label, value]);

  const createOption = async () => {
    const text = query.trim().replace(/\s+/g, ' ');
    if (!onCreate || !text || exactMatch || creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const option = await onCreate(text);
      onChange(option.value);
      setQuery(option.label);
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : 'Unable to create option.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="w-full">
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-foreground">{label}</label>
      <input
        id={inputId}
        list={listId}
        value={query}
        disabled={disabled || creating}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          setCreateError('');
          const match = options.find((option) => option.label.toLocaleLowerCase() === next.trim().toLocaleLowerCase());
          onChange(match?.value ?? '');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && onCreate && !exactMatch && query.trim()) {
            event.preventDefault();
            void createOption();
          }
        }}
        className={`w-full rounded-lg border bg-card px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50 ${error || createError ? 'border-danger' : 'border-border'}`}
        aria-invalid={Boolean(error || createError)}
        aria-describedby={error || createError ? `${inputId}-error` : undefined}
      />
      <datalist id={listId}>
        {options.map((option) => <option key={option.value} value={option.label} />)}
      </datalist>
      {onCreate && query.trim() && !exactMatch && (
        <button type="button" className="mt-1 text-xs font-medium text-primary hover:underline disabled:opacity-50" onClick={() => void createOption()} disabled={creating}>
          {creating ? 'Adding…' : `Add “${query.trim()}”`}
        </button>
      )}
      {(error || createError) && <p id={`${inputId}-error`} className="mt-1.5 text-xs text-danger">{error ?? createError}</p>}
    </div>
  );
}
