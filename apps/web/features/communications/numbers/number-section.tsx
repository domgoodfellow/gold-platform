import type { ReactNode } from 'react';
import { Card } from '@/components/surfaces/card';
import { Section, SectionHeading } from '@/components/surfaces/section';

/** One section of a number's configuration: a card on the number's page, a plain band in the drawer. */
export function NumberSection({ surface, id, title, children }: { surface: 'card' | 'plain'; id: string; title: string; children: ReactNode }) {
  return surface === 'card' ? (
    <Card as="section" aria-labelledby={id}>
      <SectionHeading id={id}>{title}</SectionHeading>
      <div className="mt-2">{children}</div>
    </Card>
  ) : (
    <Section aria-labelledby={id} className="flex flex-col gap-2 first:border-t-0 first:pt-0">
      <SectionHeading id={id}>{title}</SectionHeading>
      {children}
    </Section>
  );
}
