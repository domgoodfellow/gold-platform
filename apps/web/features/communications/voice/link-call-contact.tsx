'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText, TextInput } from '@/components/controls/inputs';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { findContactsToLink, linkCallContact, type LinkableContact } from '@/features/communications/voice/actions';

/**
 * An unknown caller becomes a known one when a person says who it was: search the directory, then
 * Link beside the contact. Only offered for a call with no contact, to a member who may place calls
 * and view contacts; nothing is created, and what is linked is the call, not the contact's record.
 * The server searches, so a business with thousands of contacts is never loaded into a list here.
 */
export function LinkCallContact({ organizationId, callId, onLinked }: { organizationId: string; callId: string; onLinked?: () => void }) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ search: string; contacts: LinkableContact[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, startLinking] = useTransition();
  const term = search.trim();

  useEffect(() => {
    if (term.length < 2) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      void findContactsToLink(organizationId, term).then((result) => {
        if (!active) return;
        setError(result.error);
        setFound({ search: term, contacts: result.contacts });
      }).catch(() => { if (active) setError('Contacts could not be searched.'); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [organizationId, term]);

  const results = found && found.search === term && term.length >= 2 ? found.contacts : null;
  const link = (contact: LinkableContact) => startLinking(async () => {
    const result = await linkCallContact(organizationId, callId, contact.id).catch(() => ({ error: 'The call could not be linked.' }));
    if (result.error) { setError(result.error); return; }
    toast.success(`Call linked to ${contact.name}.`);
    onLinked?.();
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <TextInput id={id} type="search" aria-label="Find the contact this call was with" placeholder="Search contacts" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-8" maxLength={100} />
      </div>
      {results ? (
        results.length ? (
          <ul aria-label="Matching contacts" className="divide-y divide-border">
            {results.map((contact) => (
              <li key={contact.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{contact.name}</span>
                  <span className="block truncate text-xs text-muted tabular-nums">{contact.phone ? formatPhoneForDisplay(contact.phone) : contact.email ?? 'No phone number'}</span>
                </span>
                <Button type="button" tone="secondary" size="small" disabled={linking} onClick={() => link(contact)}>Link</Button>
              </li>
            ))}
          </ul>
        ) : <p role="status" className="text-sm text-muted">No contacts match.</p>
      ) : null}
      {error ? <ErrorText role="alert">{error}</ErrorText> : null}
    </div>
  );
}
