'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import {
  PageDrawer, PageDrawerBody, PageDrawerClose, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger,
} from '@/components/panels/page-drawer';
import {
  createWebsiteAction, handOverWebsiteAction, saveClientDetailsAction, type WebsiteActionState,
} from '@/features/studio/website/actions';
import type { ClientIdentity, ClientWebsite, SiteTemplate } from '@/lib/domain/public-site/schema';

const INITIAL: WebsiteActionState = { error: null };
/** The business's own website, in the list of websites. */
const OWN = 'own';

export type ClientChoice = { id: string; name: string };
export type AccountChoice = { id: string; name: string; /** The customer's own account, as the contact's record links it. */ theirs: boolean };

export const websiteHref = (organizationId: string, siteId?: string | null) =>
  `/organizations/${organizationId}/studio/website${siteId ? `?site=${siteId}` : ''}`;

/** Which website is on screen: the business's own, or one it is building for a customer. */
export function WebsiteSwitcher({ organizationId, ownName, clients, currentId }: { organizationId: string; ownName: string; clients: readonly ClientWebsite[]; currentId: string | null }) {
  const router = useRouter();
  if (!clients.length) return null;
  return (
    <SelectField
      aria-label="Website" className="w-56" value={currentId ?? OWN}
      onValueChange={(value) => router.push(websiteHref(organizationId, value === OWN ? null : value))}
      options={[{ value: OWN, label: ownName }, ...clients.map((site) => ({ value: site.siteId, label: site.name, group: 'Clients' }))]}
    />
  );
}

/** Starts a website for one customer. Nothing about it is public until it is in their own account. */
export function NewClientWebsite({ organizationId, customers, templates, customerId, defaultOpen = false }: {
  organizationId: string; customers: readonly ClientChoice[]; templates: readonly SiteTemplate[]; customerId?: string | null; defaultOpen?: boolean;
}) {
  const formId = useId();
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [state, action, pending] = useActionState(createWebsiteAction, INITIAL);
  useEffect(() => { if (state.siteId) { toast.success('Website created.'); router.push(websiteHref(organizationId, state.siteId)); } }, [state, organizationId, router]);
  return (
    <PageDrawer widthKey="studio.website.client" open={open && !state.siteId} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button tone="secondary">New client website</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>New client website</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <form id={formId} action={action} className="grid gap-4">
            <input type="hidden" name="organizationId" value={organizationId} />
            <FormField id={`${formId}-customer`} label="Client" hint={customers.length ? 'One website for each client.' : 'Every contact already has a website here, or there are no contacts yet.'}>
              {(control) => <SelectField {...control} name="customerId" required searchable placeholder="Choose a contact" defaultValue={customerId ?? undefined} options={customers.map((entry) => ({ value: entry.id, label: entry.name }))} />}
            </FormField>
            <FormField id={`${formId}-template`} label="Start from">
              {(control) => <SelectField {...control} name="templateKey" defaultValue="" options={[{ value: '', label: 'Blank website' }, ...templates.map((entry) => ({ value: entry.key, label: entry.name }))]} />}
            </FormField>
            <FormError>{state.error}</FormError>
          </form>
        </PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerClose asChild><Button tone="secondary" disabled={pending}>Cancel</Button></PageDrawerClose>
          <Button form={formId} disabled={pending || !customers.length}>{pending ? 'Creating…' : 'Create website'}</Button>
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}

const FIELDS = [
  { name: 'displayName', label: 'Business name', most: 200, required: true },
  { name: 'tagline', label: 'Tagline', most: 200 },
  { name: 'contactEmail', label: 'Email', most: 200 },
  { name: 'contactPhone', label: 'Phone', most: 50 },
  { name: 'address', label: 'Address', most: 500 },
] as const;

/**
 * The client's own name, contact details and colour, which its header and footer show. They belong
 * to this website while it is built here; in the client's account its own settings take their place.
 */
export function ClientDetails({ organizationId, siteId, client }: { organizationId: string; siteId: string; client: ClientIdentity }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(saveClientDetailsAction, INITIAL);
  const [processed, setProcessed] = useState(state);
  if (state !== processed) { setProcessed(state); if (state.success) setOpen(false); }
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
  return (
    <PageDrawer widthKey="studio.website.client-details" open={open} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button type="button" tone="secondary" size="small">Edit client details</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Client details</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <form id={formId} action={action} className="grid gap-4">
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="siteId" value={siteId} />
            {FIELDS.map((field) => (
              <FormField key={field.name} id={`${formId}-${field.name}`} label={field.label} optional={!('required' in field)}>
                {(control) => <TextInput {...control} name={field.name} defaultValue={client[field.name] ?? ''} maxLength={field.most} required={'required' in field} />}
              </FormField>
            ))}
            <FormField id={`${formId}-intro`} label="Introduction" optional>
              {(control) => <TextArea {...control} name="intro" defaultValue={client.intro ?? ''} maxLength={2000} />}
            </FormField>
            <FormField id={`${formId}-accent`} label="Brand colour" optional hint="A hex colour, such as #2447a6.">
              {(control) => <TextInput {...control} name="accent" defaultValue={client.accent ?? ''} maxLength={7} pattern="#[0-9a-fA-F]{6}" placeholder="#2447a6" />}
            </FormField>
            <FormError>{state.error}</FormError>
          </form>
        </PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerClose asChild><Button tone="secondary" disabled={pending}>Cancel</Button></PageDrawerClose>
          <Button form={formId} disabled={pending}>{pending ? 'Saving…' : 'Save details'}</Button>
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}

/** Puts this version in the client's own account as its newest one, where they publish it. */
export function HandOver({ organizationId, versionId, versionNumber, approved, accounts, disabled }: {
  organizationId: string; versionId: string; versionNumber: number; approved: boolean; accounts: readonly AccountChoice[]; disabled: boolean;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(handOverWebsiteAction, INITIAL);
  const [processed, setProcessed] = useState(state);
  if (state !== processed) { setProcessed(state); if (state.success) setOpen(false); }
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
  return (
    <PageDrawer widthKey="studio.website.hand-over" open={open} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button size="small" disabled={disabled} title={disabled ? 'Save your changes first.' : undefined}>Hand over</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Hand over version {versionNumber}</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <form id={formId} action={action} className="grid gap-4 text-sm">
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="revisionId" value={versionId} />
            {approved ? null : <input type="hidden" name="withoutApproval" value="true" />}
            <p>It becomes the newest version of the website in their account. Nothing changes for their visitors until it is published there.</p>
            <FormField id={`${formId}-account`} label="Client’s account" hint={accounts.length ? undefined : 'You are not in any other account that lets you edit its website. Ask the client to add you to theirs.'}>
              {(control) => <SelectField {...control} name="toOrganizationId" required placeholder="Choose an account" defaultValue={accounts.find((entry) => entry.theirs)?.id} options={accounts.map((entry) => ({ value: entry.id, label: entry.name }))} />}
            </FormField>
            {approved ? <p>The client approved this version.</p> : <p className="font-medium">The client has not approved this version.</p>}
            <FormError>{state.error}</FormError>
          </form>
        </PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerClose asChild><Button tone="secondary" disabled={pending}>Cancel</Button></PageDrawerClose>
          <Button form={formId} disabled={pending || !accounts.length}>{pending ? 'Handing over…' : approved ? 'Hand over' : 'Hand over without approval'}</Button>
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}
