'use client';

import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { cx, FOCUS_RING } from '../class-names';
import { RESIZE_STEP } from './drawer-geometry';

/**
 * The leading-edge resize handle of a right-hand panel: Agent and every resizable page drawer.
 * The panel grows leftwards, so its width is its right edge less the pointer. While dragging, text
 * selection is off and the resize cursor holds across the page; the pointer is captured, so a drag
 * that crosses an iframe or leaves the window still ends. Arrow keys step, Home and End go to the
 * bounds, and a double click (or Enter) asks the owner to restore its preferred width.
 */
export function ResizeHandle({ label, value, min, max, onChange, onCommit, onReset, controls }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (width: number) => void;
  /** Told once a drag or key press has settled, with the final width (to remember it). */
  onCommit?: (width: number) => void;
  onReset?: () => void;
  /** The id of the panel this handle resizes. */
  controls?: string;
}) {
  const frame = useRef(0);
  const clamp = (width: number) => Math.round(Math.min(max, Math.max(min, width)));

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const right = (handle.parentElement ?? handle).getBoundingClientRect().right;
    const root = document.documentElement;
    const previous = { select: root.style.userSelect, cursor: root.style.cursor };
    root.style.userSelect = 'none';
    root.style.cursor = 'col-resize';
    try { handle.setPointerCapture(event.pointerId); } catch { /* Synthetic events have no capturable pointer. */ }
    let latest = value;
    const move = (next: PointerEvent) => {
      latest = clamp(right - next.clientX);
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => onChange(latest));
    };
    const stop = () => {
      cancelAnimationFrame(frame.current);
      onChange(latest);
      onCommit?.(latest);
      root.style.userSelect = previous.select;
      root.style.cursor = previous.cursor;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowLeft' ? value + RESIZE_STEP
      : event.key === 'ArrowRight' ? value - RESIZE_STEP
        : event.key === 'Home' ? min
          : event.key === 'End' ? max
            : null;
    if (next !== null) {
      event.preventDefault();
      const width = clamp(next);
      onChange(width);
      onCommit?.(width);
    } else if (event.key === 'Enter' && onReset) {
      event.preventDefault();
      onReset();
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-controls={controls}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
      data-resize-handle=""
      className={cx(
        // A 2px line inside an 8px target, so it is easy to grab without covering content.
        // The line is the handle's own ::after, so hovering the handle shades nothing else.
        'absolute inset-y-0 -left-1 z-30 flex w-2 cursor-col-resize touch-none justify-center',
        'after:h-full after:w-0.5 after:bg-transparent after:transition-colors hover:after:bg-subtle focus-visible:after:bg-accent active:after:bg-accent',
        FOCUS_RING,
      )}
    />
  );
}
