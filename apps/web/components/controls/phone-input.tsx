'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { DEFAULT_DIALING_COUNTRY, normalizePhoneNumber, PHONE_INPUT_ERROR } from '@/lib/phone';
import type { CountryCode } from 'libphonenumber-js';
import { TextInput } from './inputs';

/** Keep typed text and caret stable; format at rest and submit validated E.164. */
export function PhoneInput({
  value, defaultValue = '', name, onChange, onFocus, onBlur, pattern, maxLength, disabled, defaultCountry = DEFAULT_DIALING_COUNTRY, ...props
}: Omit<ComponentProps<typeof TextInput>, 'value' | 'defaultValue' | 'ref'> & {
  value?: string;
  defaultValue?: string;
  defaultCountry?: CountryCode;
}) {
  const [draft, setDraft] = useState(defaultValue);
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState<{ basis: string; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const raw = value ?? draft;
  const display = formatPhoneForDisplay(raw);
  const normalized = normalizePhoneNumber(raw, defaultCountry);
  const validation = raw && (!normalized || (maxLength !== undefined && normalized.length > maxLength) || (pattern && !new RegExp(`^(?:${pattern})$`).test(normalized))) ? PHONE_INPUT_ERROR : '';
  useEffect(() => { input.current?.setCustomValidity(validation); }, [validation]);

  useEffect(() => {
    if (value !== undefined) return;
    const form = input.current?.form;
    const reset = () => setDraft(defaultValue);
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [value, defaultValue]);

  return <>
    {name ? <input type="hidden" name={name} value={normalized ?? raw} disabled={disabled} form={props.form} /> : null}
    <TextInput
      {...props}
      ref={input}
      type="tel"
      maxLength={250}
      disabled={disabled}
      value={focused && editing?.basis === raw ? editing.text : display}
      aria-invalid={validation ? true : props['aria-invalid']}
      onFocus={(event) => {
        // Focus never changes the DOM value or selection. Editing begins exactly where the user clicked.
        setEditing({ basis: raw, text: event.currentTarget.value });
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => { setFocused(false); onBlur?.(event); }}
      onChange={(event) => { setDraft(event.target.value); setEditing({ basis: event.target.value, text: event.target.value }); onChange?.(event); }}
    />
  </>;
}
