'use client';

import { useState } from 'react';
import type { ComponentProps } from 'react';
import { Input } from '@/components/ui/input';

/**
 * A number box that can be cleared and retyped. The input panels store numbers
 * and ignore text that isn't one yet ("", "-", "2."), so a plain controlled box
 * snapped back to the last number: it couldn't be emptied, and "2.5" couldn't be
 * typed from scratch. This one shows exactly what is typed while it has focus,
 * and the stored value otherwise. A drop-in for <Input type="number">.
 */
export function NumberInput({ value, onFocus, onChange, onBlur, ...props }: ComponentProps<typeof Input>) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      {...props}
      type="number"
      value={draft ?? value ?? ''}
      onFocus={(e) => {
        setDraft(e.target.value);
        onFocus?.(e);
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange?.(e);
      }}
      onBlur={(e) => {
        setDraft(null);
        onBlur?.(e);
      }}
    />
  );
}
