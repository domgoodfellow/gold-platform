import { useId, type ComponentProps, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cx, FOCUS_RING_WITHIN } from '@/components/class-names';

/** A toggle choice. Exclusive selection policy remains with the caller. No nested controls. */
export function SelectableCard({ selected, className, ...props }: ComponentProps<'button'> & { selected: boolean }) {
  return <Button {...props} type={props.type ?? 'button'} variant="outline" aria-pressed={selected}
    data-slot="selectable-card" className={cx('h-auto min-h-20 w-full flex-col items-start whitespace-normal p-4 text-left aria-pressed:border-foreground aria-pressed:bg-selected', className)} />;
}

type DataAttributes = { [key: `data-${string}`]: string | undefined };

/**
 * One choice of an exclusive set, drawn as a card with the selectable card's selected fill, border
 * and focus outline. It is a native radio, so the caller's fieldset names the group and the arrow
 * keys move the selection, and its label alone is its accessible name. `preview` is a picture of
 * what the choice gives: inert and hidden from assistive technology, never focused or followed, so
 * it may be drawn by real components (a sample sidebar) without adding controls to the page.
 */
export function RadioCard({ name, value, checked, onChange, label, preview, disabled = false, className, ...data }: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  label: ReactNode;
  preview?: ReactNode;
  /** This option alone; a whole choice is disabled by its fieldset. Either way the card dims and the radio leaves the arrow-key order. */
  disabled?: boolean;
  className?: string;
} & DataAttributes) {
  const labelId = useId();
  return (
    <label {...data} data-slot="radio-card" data-state={checked ? 'checked' : 'unchecked'} className={cx(
      'flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border p-2 text-sm font-medium',
      FOCUS_RING_WITHIN,
      'has-disabled:cursor-not-allowed has-disabled:opacity-60',
      checked ? 'border-foreground bg-selected' : 'border-border hover:bg-hover',
      className,
    )}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={labelId} className="sr-only" />
      <span className="flex min-h-7 items-center justify-between gap-2 px-1">
        <span id={labelId} className="min-w-0">{label}</span>
        {checked ? <Check aria-hidden className="size-4 shrink-0" /> : null}
      </span>
      {preview ? <div inert aria-hidden data-slot="radio-card-preview" className="pointer-events-none min-w-0 overflow-hidden rounded-md border border-border">{preview}</div> : null}
    </label>
  );
}
