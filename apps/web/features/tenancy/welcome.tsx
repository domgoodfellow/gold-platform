'use client';

import { useState } from 'react';
import { Button, ButtonLink } from '@/components/controls/button';
import { Hint } from '@/components/controls/inputs';
import { Card } from '@/components/surfaces/card';
import { DividedList, PageHeading, SectionHeading } from '@/components/surfaces/section';
import { CreateBusinessForm } from './create-business-form';

/**
 * What somebody signed in with no business sees: set one up, join one, or talk to GildOps. Setting
 * one up opens the founding form in place and is the only way to it from here; nothing chosen on
 * the public site is carried in. Somebody who already belongs to a business never sees this page:
 * `/organizations` sends them into it.
 */
export function Welcome({ email }: { email: string }) {
  const [founding, setFounding] = useState(false);

  if (founding) {
    return (
      <Card className="p-6 sm:p-8">
        <div className="flex items-baseline justify-between gap-4">
          <PageHeading>Set up a new business</PageHeading>
          <Button type="button" tone="text" size="small" onClick={() => setFounding(false)}>Back</Button>
        </div>
        <CreateBusinessForm />
      </Card>
    );
  }

  return (
    <Card className="p-6 sm:p-8">
      <PageHeading>Welcome to GildOps</PageHeading>
      <DividedList className="mt-6 border-t border-border">
        <li className="flex flex-wrap items-center justify-between gap-3 py-5">
          <SectionHeading>Set up a new business</SectionHeading>
          <Button type="button" onClick={() => setFounding(true)}>Set up</Button>
        </li>
        <li className="flex flex-col gap-1 py-5">
          <SectionHeading>Join a business</SectionHeading>
          <Hint>Ask an owner to invite {email}, then open the link in the invitation email.</Hint>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-3 py-5">
          <SectionHeading>Talk to GildOps</SectionHeading>
          <ButtonLink href="/contact" tone="secondary">Contact</ButtonLink>
        </li>
      </DividedList>
    </Card>
  );
}
