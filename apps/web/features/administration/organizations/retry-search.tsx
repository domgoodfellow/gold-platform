'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Button } from '@/components/controls/button';

/** Ask the carrier again with exactly the criteria in the address. */
export function RetrySearch() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button type="button" size="small" tone="secondary" loading={pending} disabled={pending} onClick={() => start(() => router.refresh())}>
      {pending ? 'Searching…' : 'Search again'}
    </Button>
  );
}
