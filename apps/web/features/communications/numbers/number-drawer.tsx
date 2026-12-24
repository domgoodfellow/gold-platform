'use client';


import { useState, type ReactNode } from 'react';
import { ButtonLink } from '@/components/controls/button';
import {
  PageDrawer,
  PageDrawerActions,
  PageDrawerBody,
  PageDrawerContent,
  PageDrawerFooter,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerTrigger,
} from '@/components/panels/page-drawer';

/**
 * A number's configuration opened from the Numbers list, in the shared page drawer, so the list
 * stays in view while one number is changed. The sections are the number page's own
 * (`NumberSections`); the page remains for its call history.
 */
export function NumberDrawer({ title, status, href, children }: { title: string; status: ReactNode; href: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <PageDrawer widthKey="communications.number" open={open} onOpenChange={setOpen} size="standard" expandable>
      <PageDrawerTrigger asChild>
        <button type="button" className="text-left font-medium underline underline-offset-4">{title}</button>
      </PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader status={status}>
          <PageDrawerTitle>{title}</PageDrawerTitle>
        </PageDrawerHeader>
        <PageDrawerBody className="flex flex-col gap-5">{children}</PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerActions secondary={<ButtonLink href={href} tone="secondary" size="small">Open number page</ButtonLink>} />
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}

