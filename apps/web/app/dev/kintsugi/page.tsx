import { notFound } from 'next/navigation';
import { KintsugiLab } from '@/features/dev/kintsugi-lab';

/** Development-only: the Kintsugi composition lab. Never served outside development. */
export default function KintsugiLabPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <KintsugiLab />;
}
