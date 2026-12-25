import { notFound } from 'next/navigation';
import { MarketingShell } from '@/components/marketing/marketing-shell';
import { CompositionPreview } from '@/features/dev/composition-preview';
import { initialLabState } from '@/features/dev/composition-lab-state';
import { PLATFORM_NAME } from '@/lib/brand';

/**
 * Development-only: the lab's preview frame, one composition inside GildOps' marketing frame.
 * `?mode=repair`, `?progress=0.4` and `?still=1` fix its first state. Never served outside development.
 */
export default async function CompositionPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { mode, progress, still } = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return (
    <MarketingShell name={PLATFORM_NAME} logoUrl={null} tagline={null} contactEmail={null} contactPhone={null}>
      <CompositionPreview initial={initialLabState({ mode: one(mode), progress: one(progress), still: one(still) })} />
    </MarketingShell>
  );
}
