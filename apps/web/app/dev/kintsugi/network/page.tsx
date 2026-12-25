import { notFound } from 'next/navigation';
import { NetworkLab } from '@/features/dev/kintsugi-network-lab';

/** Development-only: the shared geometry network lab. Never served outside development. */
export default function NetworkLabPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <NetworkLab />;
}
