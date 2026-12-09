'use client';

import { Button } from '@/components/controls/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/controls/confirm-submit';
import { ProvisionForm } from '@/features/administration/organizations/provision-form';

export function ProvisionOrganizationDialog({ templates }: { templates: { key: string; name: string }[] }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="small">Provision organization</Button>
      </DialogTrigger>
      <DialogContent className="w-[min(48rem,calc(100%-2rem))] max-w-none">
        <DialogHeader>
          <DialogTitle>Provision organization</DialogTitle>
          <DialogDescription>Create the business and name its owner, who already has a GildOps account.</DialogDescription>
        </DialogHeader>
        <ProvisionForm compact templates={templates} />
      </DialogContent>
    </Dialog>
  );
}
