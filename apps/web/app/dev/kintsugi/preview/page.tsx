import { notFound } from 'next/navigation';
import { MarketingShell } from '@/components/marketing/marketing-shell';
import { KintsugiPreview } from '@/features/dev/kintsugi-preview';
import { initialLabState } from '@/features/dev/kintsugi-state';
import { PLATFORM_NAME } from '@/lib/brand';

/**
 * Development-only: the lab's preview frame, one composition inside GildOps' marketing frame.
 * `?mode=repair`, `?progress=0.4` and `?still=1` fix its first state. Never served outside development.
 */
export default async function KintsugiPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { mode, progress, still } = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return (
    <MarketingShell name={PLATFORM_NAME} logoUrl={null} tagline={null} contactEmail={null} contactPhone={null}>
      <KintsugiPreview initial={initialLabState({ mode: one(mode), progress: one(progress), still: one(still) })} />
    </MarketingShell>
  );
}
