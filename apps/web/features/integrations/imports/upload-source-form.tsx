'use client';

import { useActionState } from 'react';
import { acceptFor } from '@/lib/domain/files/formats';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import type { ImportDestination } from '@/lib/route/library';
import {
  uploadSourceAction,
  type UploadState,
} from '@/features/integrations/imports/actions';

const UPLOAD_INITIAL: UploadState = { error: null };
/** The host refuses a request over about 4.5 MB, so anything near it is compressed first. */
const COMPRESS_OVER = 3 * 1024 * 1024;

/** A large CSV is sent compressed: text shrinks several times over, and the server opens it again. */
export async function compressLargeFile(form: FormData): Promise<FormData> {
  const file = form.get('file');
  if (file instanceof File && file.size > COMPRESS_OVER && typeof CompressionStream !== 'undefined') {
    const body = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    form.set('file', new File([body], file.name, { type: 'application/gzip' }));
    form.set('compressed', 'gzip');
  }
  return form;
}

const upload = async (previous: UploadState, form: FormData) => uploadSourceAction(previous, await compressLargeFile(form));

export function UploadSourceForm({ organizationId, into = 'contacts' }: { organizationId: string; into?: ImportDestination }) {
  const [state, formAction, pending] = useActionState(upload, UPLOAD_INITIAL);

  return (
    <form action={formAction} className="mt-4 flex flex-col gap-3">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="into" value={into} />
      <input
        name="file"
        type="file"
        accept={acceptFor('crm_import')}
        required
        aria-label="CSV file"
        className="text-sm file:mr-3 file:rounded file:border file:border-border file:bg-transparent file:px-3 file:py-1.5 file:text-sm dark:file:border-white/20"
      />
      <Button type="submit" disabled={pending} className="w-fit">
        {pending ? 'Reading file…' : 'Continue'}
      </Button>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}
