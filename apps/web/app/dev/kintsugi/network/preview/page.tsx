import { notFound } from 'next/navigation';
import { MarketingShell } from '@/components/marketing/marketing-shell';
import { NetworkPreview } from '@/features/dev/kintsugi-network-preview';
import { PLATFORM_NAME } from '@/lib/brand';

/**
 * Development-only: the network lab's preview frame, connected sections inside GildOps' marketing
 * frame. `?progress=0.4` and `?still=1` fix its first state. Never served outside development.
 */
export default async function NetworkPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { progress, still } = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const value = Number(one(progress) ?? Number.NaN);
  return (
    <MarketingShell name={PLATFORM_NAME} logoUrl={null} tagline={null} contactEmail={null} contactPhone={null}>
      <NetworkPreview initial={{ progress: Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null, still: one(still) === '1' }} />
    </MarketingShell>
  );
}
