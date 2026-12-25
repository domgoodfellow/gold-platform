import { notFound } from 'next/navigation';
import { CompositionLab } from '@/features/dev/composition-lab';

/** Development-only: the composition lab. Never served outside development. */
export default function CompositionLabPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <CompositionLab />;
}
