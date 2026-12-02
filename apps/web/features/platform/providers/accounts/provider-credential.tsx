'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, TextInput } from '@/components/controls/inputs';
import { revealProviderCredentialAction } from '@/app/organizations/[organizationId]/administration/providers/[providerKey]/actions';

/** Masking is presentation; authorization and audited disclosure happen on the server. */
export function ProviderCredential({ accountId }: { accountId: string }) {
  const id = useId();
  const [secret, setSecret] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const hide = useCallback(() => {
    request.current += 1;
    setSecret(null);
    setPending(false);
  }, []);

  useEffect(() => {
    const onVisibility = () => { if (document.hidden) hide(); };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      request.current += 1;
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hide]);

  useEffect(() => {
    if (secret === null) return;
    const timer = window.setTimeout(hide, 30_000);
    return () => window.clearTimeout(timer);
  }, [secret, hide]);

  async function reveal() {
    const current = ++request.current;
    setPending(true);
    setError(null);
    try {
      const result = await revealProviderCredentialAction(accountId);
      if (request.current !== current) return;
      setSecret(result.secret);
      setError(result.error);
    } catch {
      if (request.current === current) setError('The credential could not be revealed. Try again.');
    } finally {
      if (request.current === current) setPending(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" onKeyDown={(event) => { if (event.key === 'Escape') hide(); }}>
      <FieldLabel htmlFor={id}>Stored credential</FieldLabel>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <TextInput id={id} aria-label={secret === null ? 'Stored credential, hidden' : 'Stored credential, revealed'}
          className="min-w-0 flex-1 font-mono" readOnly value={secret ?? '••••••••••••'}
          autoComplete="off" spellCheck={false} />
        <Button type="button" tone="secondary" size="small" aria-controls={id} aria-expanded={secret !== null}
          disabled={pending} onClick={secret === null ? reveal : hide}>
          {pending ? 'Revealing…' : secret === null ? 'Reveal' : 'Hide'}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
