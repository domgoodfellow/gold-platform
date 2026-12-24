'use client';

import { useState, type ReactNode } from 'react';
import { FieldLabel, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { Switch } from '@/components/ui/switch';

/**
 * The small controls the composition editor is built from: a labelled select, switch, range,
 * text and colour field. Each is the shared input it wraps, laid out for a narrow inspector.
 */

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3" aria-label={title}>
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  );
}

export function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <div className="grid gap-1">
      <FieldLabel htmlFor={id} className="text-sm">{label}</FieldLabel>
      <SelectField id={id} value={value} options={[...options]} onValueChange={onChange} size="small" />
    </div>
  );
}

export function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <FieldLabel htmlFor={id} className="text-sm font-normal">{label}</FieldLabel>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** A native range input: the system has no shared slider. Its value is shown beside the label. */
export function Range({ id, label, value, onChange, min = 0, max = 1, step = 0.01, format = (current: number) => current.toFixed(2) }: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (value: number) => string;
}) {
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <FieldLabel htmlFor={id} className="text-sm font-normal">{label}</FieldLabel>
        <output htmlFor={id} className="text-sm tabular-nums text-muted">{format(value)}</output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-[var(--foreground)]"
      />
    </div>
  );
}

export function Text({ id, label, value, onChange, multiline = false }: { id: string; label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  return (
    <div className="grid gap-1">
      <FieldLabel htmlFor={id} className="text-sm">{label}</FieldLabel>
      {multiline ? (
        <TextArea id={id} rows={3} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <TextInput id={id} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
    </div>
  );
}

const HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/**
 * A hex colour, typed (so a translucent colour can be given), with a swatch of what it is now. Only
 * a complete colour reaches the document; while one is being typed the field keeps its own text.
 */
export function Colour({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? value;
  return (
    <div className="grid grid-cols-[1fr_auto] items-end gap-2">
      <div className="grid gap-1">
        <FieldLabel htmlFor={id} className="text-sm font-normal">{label}</FieldLabel>
        <TextInput
          id={id} value={shown} spellCheck={false} aria-invalid={typed !== null && !HEX.test(typed) ? true : undefined}
          onChange={(event) => {
            const next = event.target.value.trim();
            if (HEX.test(next)) { setTyped(null); onChange(next); } else setTyped(next);
          }}
          onBlur={() => setTyped(null)}
        />
      </div>
      <span aria-hidden className="mb-1.5 size-6 rounded border border-border" style={{ background: HEX.test(shown) ? shown : 'transparent' }} />
    </div>
  );
}
