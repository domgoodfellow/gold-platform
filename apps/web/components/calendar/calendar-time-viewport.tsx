'use client';
import { useEffect, useRef, type ReactNode } from 'react';
export function CalendarTimeViewport({ children, period, focusColumn, columns }: { children: ReactNode; period: string; focusColumn: number; columns: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    // Open just above 8 a.m., so that hour's label clears the sticky day headings.
    ref.current.scrollTop = 8 * 96 - 16;
    // The time axis stays pinned on the left, so only the day columns share the scroll width.
    // Scroll sideways only when the focused day would not otherwise be wholly in view.
    const axis = ref.current.querySelector<HTMLElement>('[data-calendar-time-axis]')?.offsetWidth ?? 0;
    const column = (ref.current.scrollWidth - axis) / columns;
    ref.current.scrollLeft = (focusColumn + 1) * column <= ref.current.clientWidth - axis ? 0 : focusColumn * column;
  }, [period, focusColumn, columns]);
  return <div ref={ref} className="h-full min-h-0 overflow-auto" data-calendar-time-scroll>{children}</div>;
}
