'use client';

import { ErrorText } from '@/components/controls/inputs';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import type { SetupActionState } from '@/features/setup/actions';

/** Shared across every setup form below: the one shape `useActionState` returns here. */
export function Error({ state }: { state: SetupActionState }) {
  if (!state.error) return null;
  return (
    <ErrorText role="alert" className="mt-1">
      {state.error}
    </ErrorText>
  );
}

export function Section({ title, children, hidden = false }: { title: string; children: React.ReactNode; hidden?: boolean }) {
  return (
    <Card as="section" className="mt-4" hidden={hidden}>
      <SectionHeading>{title}</SectionHeading>
      <div className="mt-2 space-y-2">{children}</div>
    </Card>
  );
}
